#!/usr/bin/env python3
"""
Addis 4H stream watchdog — keeps the YouTube live stream running.

Every minute it checks two things:
  1. OBS: is OBS running, is it streaming, and is data still flowing? (through OBS's built-in WebSocket server)
  2. YouTube: does the channel's /live page show a live broadcast right now?

A problem must be seen several checks in a row before it acts (default 3 = about 3 minutes). Then it recovers like you would by hand:
  1. STOP the stream (and make sure it stays stopped)
  2. WAIT 5 minutes, so YouTube really closes the old broadcast (2 minutes was too short: 8 of 762 tries worked)
  3. wait for the internet, if it is down
  4. REFRESH the browser sources in OBS
  5. START the stream
If the live keeps dropping (2 drops in 3 hours), it stops trying: every new broadcast sends your followers another
notification. It tests the upload speed, keeps the stream off for 2.5 hours, tests again, and only starts when the
internet is good enough. Pressing Start Streaming in OBS yourself ends the hold at once.
If the live isn't back: the 2nd try waits 10 minutes, and from the 3rd try on OBS itself is closed and opened again too.
Each action can send you a Telegram message. Everything is written to watchdog.log.

Run:   python3 obs_watchdog.py                 (uses watchdog.ini next to this file)
Test:  python3 obs_watchdog.py --check-once    (one check, prints what it sees, changes nothing)
Safe:  python3 obs_watchdog.py --dry-run       (full loop, but only logs what it WOULD do)
Now:   python3 obs_watchdog.py --recover-now   (do the 5 steps once, right now: this interrupts the live)
"""
import argparse
import configparser
import json
import logging
import os
import re
import shlex
import signal
import subprocess
import sys
import time
from dataclasses import dataclass, field
from logging.handlers import RotatingFileHandler

import requests

HERE = os.path.dirname(os.path.abspath(__file__))
log = logging.getLogger("watchdog")

DEFAULTS = {
    "obs": {"host": "localhost", "port": "4455", "password": "",
            "launch_cmd": "obs --startstreaming --disable-shutdown-check --minimize-to-tray",
            "process_name": "obs", "start_wait_sec": "40"},
    "youtube": {"channel": "https://www.youtube.com/@addis-chart-signals", "check": "yes"},
    "check": {"interval_sec": "60", "confirm": "3", "grace_sec": "180", "stream_restarts_before_obs_restart": "2",
              "max_obs_restarts_per_hour": "4", "youtube_reset_sec": "0",
              "offline_wait_sec": "300", "offline_wait_max_sec": "600",
              "frequent_drops": "2", "frequent_window_hours": "3", "hold_hours": "2.5", "hold_retest_min": "30",
              "min_upload_mbps": "0"},
    "telegram": {"bot_token": "", "chat_id": ""},
    "log": {"file": "watchdog.log"},
}


def load_config(path):
    cp = configparser.ConfigParser(interpolation=None)
    cp.read_dict(DEFAULTS)
    if path and os.path.exists(path):
        cp.read(path, encoding="utf-8")
    # people often write  bot_token = "123:abc"  — the quotes would become part of the value
    for sec in cp.sections():
        for k, v in cp.items(sec):
            v2 = v.strip()
            if len(v2) >= 2 and v2[0] == v2[-1] and v2[0] in "\"'":
                cp.set(sec, k, v2[1:-1].strip())
    return cp


# ------------------------------------------------------------------ YouTube
UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/126.0 Safari/537.36")


def parse_live_page(html):
    """Read a channel's /live page. Returns (state, video_id).
    state: 'live', 'upcoming', 'offline', or None when the page can't be judged (e.g. a YouTube bot check)."""
    vid = None
    m = (re.search(r'<link rel="canonical" href="https://www\.youtube\.com/watch\?v=([\w-]{11})"', html)
         or re.search(r'"currentVideoEndpoint":\{.{0,400}?"videoId":"([\w-]{11})"', html))
    if m:
        vid = m.group(1)
    if (re.search(r'"isLiveNow"\s*:\s*true', html)
            # the view counter under a live video: {"text":"12 watching now"}]},"isLive":true
            or re.search(r'"isLive"\s*:\s*true\s*,\s*"extraShortViewCount"', html)
            or re.search(r'watching now"\}\]\}\s*,\s*"isLive"\s*:\s*true', html)):
        return "live", vid
    if re.search(r'"isUpcoming"\s*:\s*true', html) or '"upcomingEventData"' in html:
        return "upcoming", vid
    # a live watch page without the microformat: playability says it is live content and no end time
    if vid and re.search(r'"isLive"\s*:\s*true', html) and not re.search(r'"endTimestamp"', html):
        return "live", vid
    if "confirm you\u2019re not a bot" in html or "confirm you're not a bot" in html:
        return None, vid          # can't tell: never restart because of this
    return "offline", vid


def youtube_state(channel, timeout=15):
    """'live' / 'upcoming' / 'offline', or None when YouTube could not be reached (no internet etc.)."""
    url = channel.rstrip("/") + "/live"
    try:
        r = requests.get(url, headers={"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"},
                         cookies={"CONSENT": "YES+cb", "SOCS": "CAI"}, timeout=timeout)
        if r.status_code >= 500 or r.status_code == 429:
            return None, None
        state, vid = parse_live_page(r.text)
        if state is None:
            log.debug("YouTube answered with a bot check; live state unknown")
        return state, vid
    except requests.RequestException as e:
        log.debug("YouTube check failed: %s", e)
        return None, None


def youtube_video_state(vid, timeout=15):
    """Is this one video still live? Used to double-check before trusting an 'offline' channel page."""
    try:
        r = requests.get("https://www.youtube.com/watch?v=" + vid,
                         headers={"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"},
                         cookies={"CONSENT": "YES+cb", "SOCS": "CAI"}, timeout=timeout)
        if r.status_code >= 400:
            return None
        return parse_live_page(r.text)[0]
    except requests.RequestException:
        return None


def internet_ok(timeout=8):
    for u in ("https://www.google.com/generate_204", "https://cloudflare.com/cdn-cgi/trace"):
        try:
            if requests.get(u, timeout=timeout).status_code < 500:
                return True
        except requests.RequestException:
            pass
    return False


def upload_test(samples=5, size=1_000_000, pause=4):
    """Upload speed in Mbit/s, as (typical, slowest, failed uploads). None when the test server can't be used."""
    speeds, failed, data = [], 0, os.urandom(size)
    for i in range(samples):
        t = time.time()
        try:
            r = requests.post("https://speed.cloudflare.com/__up", data=data, headers={"User-Agent": UA}, timeout=(10, 45))
            if r.status_code < 400:
                speeds.append(size * 8 / 1e6 / max(0.01, time.time() - t))
            else:
                log.info("Speed test answered %s", r.status_code)
        except requests.RequestException:
            failed += 1
        if i < samples - 1:
            time.sleep(pause)
    if not speeds:
        return (0.0, 0.0, failed) if failed and not internet_ok() else None
    speeds.sort()
    return speeds[len(speeds) // 2], speeds[0], failed


# ------------------------------------------------------------------ OBS
@dataclass
class ObsStatus:
    reachable: bool
    streaming: bool = False
    reconnecting: bool = False
    bytes: int = 0
    skipped: int = 0
    total: int = 0
    error: str = ""


class Obs:
    def __init__(self, cfg, dry_run=False):
        self.host = cfg.get("obs", "host")
        self.port = cfg.getint("obs", "port")
        self.password = cfg.get("obs", "password")
        self.launch_cmd = cfg.get("obs", "launch_cmd")
        self.process_name = cfg.get("obs", "process_name")
        self.start_wait = cfg.getint("obs", "start_wait_sec")
        self.dry_run = dry_run

    def _client(self):
        import obsws_python as obs  # imported here so --help works without it
        return obs.ReqClient(host=self.host, port=self.port, password=self.password, timeout=5)

    def status(self):
        try:
            cl = self._client()
            try:
                s = cl.get_stream_status()
                return ObsStatus(True, bool(s.output_active), bool(s.output_reconnecting), int(s.output_bytes or 0),
                                 int(s.output_skipped_frames or 0), int(s.output_total_frames or 0))
            finally:
                try:
                    cl.disconnect()
                except Exception:
                    pass
        except Exception as e:
            return ObsStatus(False, error=f"{type(e).__name__}: {e}")

    def start_stream(self):
        """Press Start Streaming and check that OBS really streams."""
        if self.dry_run:
            log.info("[dry-run] would press Start Streaming"); return True
        try:
            cl = self._client()
            try:
                cl.start_stream()
            finally:
                cl.disconnect()
        except Exception as e:
            log.info("Start Streaming: %s", e)      # code 500 = it is already starting; the check below decides
        for _ in range(15):
            st = self.status()
            if st.reachable and st.streaming:
                log.info("OBS is streaming again"); return True
            time.sleep(2)
        log.warning("OBS did not start streaming"); return False

    def stop_stream(self):
        """Press Stop Streaming and wait until OBS really stopped. False = it is stuck."""
        for attempt in range(2):
            try:
                cl = self._client()
                try:
                    cl.stop_stream()
                finally:
                    cl.disconnect()
            except Exception as e:
                log.info("Stop Streaming: %s", e)
            for _ in range(15):
                time.sleep(2)
                st = self.status()
                if not st.reachable:
                    return False
                if not st.streaming:
                    return True
        return False

    def hold_stopped(self, seconds):
        """Keep the stream off for this long without a break. If OBS starts by itself, stop it and count again."""
        until, again = time.time() + seconds, 0
        while time.time() < until:
            time.sleep(min(10, max(0.5, until - time.time())))
            st = self.status()
            if st.reachable and st.streaming and again < 3:
                again += 1
                log.info("The stream started too early — stopping it and waiting again")
                if self.stop_stream():
                    until = time.time() + seconds

    def refresh_browsers(self):
        """The Refresh button of every browser source (the live screen page is loaded again)."""
        try:
            cl = self._client()
            try:
                names = [x["inputName"] for x in cl.get_input_list("browser_source").inputs]
                for n in names:
                    cl.press_input_properties_button(n, "refreshnocache")
            finally:
                cl.disconnect()
            log.info("Refreshed browser sources: %s", ", ".join(names) or "none found")
            if names:
                time.sleep(20)          # let the page load its charts
        except Exception as e:
            log.info("Refreshing the browser sources: %s", e)      # not a reason to stay offline

    def go_off(self):
        """Stop the stream and leave it off (for a hold)."""
        if self.dry_run:
            log.info("[dry-run] would stop the stream and keep it off"); return
        st = self.status()
        if st.reachable and st.streaming and not self.stop_stream():
            log.info("OBS can't stop the stream — closing OBS"); self.close_obs()

    def recover(self, wait, restart_obs=False, net=None, off_for=0):
        """Stop -> wait -> internet -> refresh (or restart OBS) -> start. off_for: seconds the stream has already been off."""
        if self.dry_run:
            log.info("[dry-run] would stop the stream, wait %s s, %s and start streaming", wait, "restart OBS" if restart_obs else "refresh OBS"); return True
        st = self.status()
        if st.reachable and st.streaming:
            off_for = 0
            if self.stop_stream():
                log.info("Step 1: stream stopped")
            else:
                log.info("Step 1: OBS can't stop the stream — closing OBS"); restart_obs = True
        elif not st.reachable:
            restart_obs = True
        if restart_obs:
            self.close_obs()
        left = max(0, wait - off_for)
        log.info("Step 2: keeping the stream off for %d s so YouTube closes the old broadcast", left)
        if restart_obs:
            time.sleep(left)
        else:
            self.hold_stopped(left)
        waited = 0
        while net and not net():
            if waited % 600 == 0:
                log.info("Step 3: no internet — waiting for it before starting")
            time.sleep(30); waited += 30
        if restart_obs:
            log.info("Step 4: opening OBS again")
            return self.open_obs()
        log.info("Step 4: refreshing OBS")
        self.refresh_browsers()
        log.info("Step 5: starting the stream")
        return self.start_stream()

    def running(self):
        try:
            return subprocess.run(["pgrep", "-x", self.process_name], capture_output=True).returncode == 0
        except FileNotFoundError:
            return True  # no pgrep (Windows): assume yes

    def close_obs(self):
        if not self.running():
            return
        log.info("Closing OBS…")
        subprocess.run(["pkill", "-TERM", "-x", self.process_name])
        for _ in range(15):
            time.sleep(1)
            if not self.running():
                return
        log.info("OBS did not close — forcing it")
        subprocess.run(["pkill", "-KILL", "-x", self.process_name]); time.sleep(2)

    def open_obs(self):
        log.info("Starting OBS: %s", self.launch_cmd)
        subprocess.Popen(shlex.split(self.launch_cmd), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         start_new_session=True, cwd=os.path.expanduser("~"))
        # wait for the WebSocket server, then make sure the stream is on
        deadline = time.time() + self.start_wait + 60
        while time.time() < deadline:
            time.sleep(3)
            if self.status().reachable:
                time.sleep(8)                      # --startstreaming needs a moment
                return self.status().streaming or self.start_stream()
        log.warning("OBS did not come back within %s s", self.start_wait + 60)
        return False


# ------------------------------------------------------------------ Telegram
class Notifier:
    def __init__(self, cfg, dry_run=False):
        self.token = cfg.get("telegram", "bot_token").strip()
        self.chat = cfg.get("telegram", "chat_id").strip()
        self.dry_run = dry_run

    def send(self, text):
        log.info("NOTICE: %s", text)
        if not (self.token and self.chat) or self.dry_run:
            return
        try:
            requests.post(f"https://api.telegram.org/bot{self.token}/sendMessage",
                          data={"chat_id": self.chat, "text": "🛠 Stream watchdog: " + text}, timeout=10)
        except requests.RequestException as e:
            log.warning("Telegram message failed: %s", type(e).__name__)      # the full text would put the bot token in the log


# ------------------------------------------------------------------ the watchdog
@dataclass
class Counters:
    obs_down: int = 0
    not_streaming: int = 0
    stalled: int = 0
    yt_offline: int = 0
    yt_unknown: int = 0
    tries: int = 0                      # recoveries since YouTube was last seen live
    obs_restarts: list = field(default_factory=list)


class Watchdog:
    def __init__(self, cfg, obs, notifier, yt=youtube_state, net=internet_ok, clock=time.time, sleep=time.sleep,
                 yt_video=None, speed=upload_test, state_file=None):
        self.cfg = cfg
        self.obs, self.n = obs, notifier
        self.yt, self.net, self.clock, self.sleep = yt, net, clock, sleep
        self.channel = cfg.get("youtube", "channel")
        self.check_yt = cfg.getboolean("youtube", "check")
        self.confirm = cfg.getint("check", "confirm")
        self.grace = cfg.getint("check", "grace_sec")
        self.max_stream_restarts = cfg.getint("check", "stream_restarts_before_obs_restart")
        self.max_obs_per_hour = cfg.getint("check", "max_obs_restarts_per_hour")
        # an old, too short youtube_reset_sec in watchdog.ini doesn't shorten the wait
        self.wait = max(cfg.getint("check", "offline_wait_sec"), cfg.getint("check", "youtube_reset_sec"))
        self.wait_max = max(self.wait, cfg.getint("check", "offline_wait_max_sec"))
        # too many drops -> hold
        self.speed, self.state_file = speed, state_file
        self.drops, self.hold_until, self.bitrate = [], 0.0, 0.0      # times the live was lost; end of the hold; Mbit/s OBS sends
        self.last_time = None
        self.max_drops = cfg.getint("check", "frequent_drops")        # 0 = never hold
        self.window = cfg.getfloat("check", "frequent_window_hours") * 3600
        self.hold = cfg.getfloat("check", "hold_hours") * 3600
        self.retest = cfg.getfloat("check", "hold_retest_min") * 60
        self.min_upload = cfg.getfloat("check", "min_upload_mbps")    # 0 = 1.5 x what OBS sends
        self._load()
        self.off_since = None        # when the stream was first seen off
        self.c = Counters()
        self.quiet_until = 0.0
        self.told_weak = False
        self.last_bytes = None
        self.was_live = None
        self.yt_video = yt_video      # checks the last live video directly (main() passes youtube_video_state)
        self.last_vid = None

    def _grace(self, why):
        self.quiet_until = self.clock() + self.grace
        log.info("Waiting %s s for %s", self.grace, why)

    # the drops and the hold survive a restart of the watchdog
    def _load(self):
        try:
            with open(self.state_file, encoding="utf-8") as f:
                d = json.load(f)
            self.drops, self.hold_until, self.bitrate = [float(x) for x in d["drops"]], float(d["hold_until"]), float(d["bitrate"])
        except (OSError, TypeError, ValueError, KeyError):
            pass

    def _save(self):
        if self.state_file:
            try:
                with open(self.state_file, "w", encoding="utf-8") as f:
                    json.dump({"drops": self.drops, "hold_until": self.hold_until, "bitrate": self.bitrate}, f)
            except OSError as e:
                log.info("Can't save the state: %s", e)

    def _internet(self):
        """Test the upload. Returns (good enough?, text). An impossible test counts as good: the hold itself already helped."""
        need = self.min_upload or (max(1.0, self.bitrate * 1.5) if self.bitrate else 4.0)
        r = self.speed()
        if r is None:
            return True, "the speed test server didn't answer"
        mid, low, failed = r
        good = mid >= need and low >= need / 1.5 and failed == 0
        return good, (f"upload {mid:.1f} Mbit/s, slowest {low:.1f}{f', {failed} of 5 uploads failed' if failed else ''} "
                      f"(needs {need:.1f})")

    def _start_hold(self, why):
        self.obs.go_off()
        good, text = self._internet()
        self.hold_until = self.clock() + self.hold
        self.c = Counters(obs_restarts=self.c.obs_restarts)
        self.last_bytes, self.quiet_until = None, 0.0
        self._save()
        self.n.send(f"{why}. The live dropped {len(self.drops)} times in {self.window / 3600:g} hours, so I keep it off until "
                    f"{time.strftime('%H:%M', time.localtime(self.hold_until))} to spare your followers more notifications. "
                    f"Internet: {text}{'' if good else ' — too weak'}. To go live sooner, press Start Streaming in OBS.")

    def _hold_step(self, st, now):
        """One check during a hold."""
        if st.reachable and st.streaming:
            self.hold_until = 0.0; self.drops = []; self._save()
            self.n.send("The stream was started by hand → the hold is over, watching again.")
            self._grace("YouTube to show the live"); return "hold ended by hand"
        if now < self.hold_until:
            return f"on hold, {(self.hold_until - now) / 60:.0f} min left"
        good, text = self._internet()
        if not good:
            self.hold_until = self.clock() + self.retest; self._save()
            log.info("Hold: %s — too weak, testing again in %.0f min", text, self.retest / 60)
            if not self.told_weak:
                self.told_weak = True
                self.n.send(f"The hold is over but the internet is still too weak: {text}. Testing again every {self.retest / 60:.0f} min; "
                            "the live starts when it is good.")
            return "hold extended"
        self.hold_until, self.told_weak = 0.0, False; self._save()
        self.n.send(f"The hold is over. Internet: {text} → going live again.")
        ok = self.obs.recover(0, not st.reachable, self.net, 0)
        self.last_bytes = self.off_since = None
        if not ok:
            self.n.send("The stream did not start again. Please check the computer.")
        self._grace("YouTube to show the live again"); return "hold over"

    def _recover(self, why, restart_obs=False):
        now = self.clock()
        if self.was_live:                                             # a live was lost (a failed try is not a new drop)
            self.was_live = False
            self.drops = [t for t in self.drops if now - t < self.window] + [now]; self._save()
            if self.max_drops and len(self.drops) >= self.max_drops:
                self._start_hold(why); return
        self.c.obs_restarts = [t for t in self.c.obs_restarts if now - t < 3600]
        restart_obs = restart_obs or self.c.tries >= self.max_stream_restarts
        if restart_obs and len(self.c.obs_restarts) >= self.max_obs_per_hour:
            if not self.obs.running():
                self.n.send(f"{why} — but OBS was already restarted {len(self.c.obs_restarts)} times in the last hour. "
                            "Not restarting again; please check the computer.")
                self._grace("the next try"); return
            restart_obs = False      # OBS is open: only stop and start the stream
        wait = self.wait if self.c.tries == 0 else self.wait_max
        off_for = now - self.off_since if self.off_since is not None else 0
        what = "restart OBS" if restart_obs else "refresh OBS and start"
        left = max(0, wait - off_for)
        self.n.send(f"{why} → stream off for {left / 60:.0f} min, then {what} (try {self.c.tries + 1})."
                    if left >= 30 else f"{why} → {what} (try {self.c.tries + 1}).")
        if restart_obs:
            self.c.obs_restarts.append(now)
        ok = self.obs.recover(wait, restart_obs, self.net, off_for)
        self.c = Counters(obs_restarts=self.c.obs_restarts, tries=self.c.tries + 1)
        self.last_bytes = self.off_since = None
        if not ok:
            self.n.send("The stream did not start again. Please check the computer.")
        self.was_live = False
        if ok and self.c.tries == 3:
            self.n.send("Still not live after 3 tries. Please open YouTube Studio → Go live and check that Auto-start is on "
                        "and that no old broadcast is still open.")
        self._grace("YouTube to show the live again")

    def step(self):
        """One check. Returns a short text of what it saw (also logged)."""
        now = self.clock()
        st = self.obs.status()
        if self.hold_until:
            text = self._hold_step(st, now); log.info("OBS: %s · %s", "streaming" if st.streaming else "off", text)
            return text
        # data must keep flowing while streaming
        stalled = False
        if st.reachable and st.streaming:
            if self.last_bytes is not None and st.bytes == self.last_bytes and not st.reconnecting:
                stalled = True
            if self.last_bytes is not None and st.bytes > self.last_bytes and self.last_time and now > self.last_time and not st.reconnecting:
                rate = (st.bytes - self.last_bytes) * 8 / 1e6 / (now - self.last_time)
                self.bitrate = rate if not self.bitrate else max(rate, self.bitrate * 0.98)      # what a healthy stream needs
            self.last_bytes, self.last_time = st.bytes, now
            self.off_since = None
        else:
            self.last_bytes = None
            if self.off_since is None:
                self.off_since = now

        yt_state, vid = (None, None)
        if self.check_yt and st.reachable and st.streaming and not stalled:
            yt_state, vid = self.yt(self.channel)

        seen = (f"OBS: {'not reachable (' + st.error + ')' if not st.reachable else ('streaming' if st.streaming else 'NOT streaming')}"
                f"{' (reconnecting)' if st.reconnecting else ''}{' (no data flowing)' if stalled else ''}"
                f" · YouTube: {yt_state or ('—' if not self.check_yt or not (st.reachable and st.streaming) else 'unknown')}"
                f"{' (' + vid + ')' if vid else ''}")
        log.info(seen)

        if now < self.quiet_until:
            if yt_state == "live":
                self.quiet_until = 0
            else:
                return seen + " · waiting after the last action"

        # 1. OBS not reachable
        if not st.reachable:
            self.c.obs_down += 1
            if self.c.obs_down >= self.confirm:
                self._recover("OBS is not responding" if self.obs.running() else "OBS is not running", restart_obs=True)
            return seen
        self.c.obs_down = 0

        # 2. not streaming (or the stream is stuck)
        if not st.streaming or stalled:
            key = "stalled" if stalled else "not_streaming"
            setattr(self.c, key, getattr(self.c, key) + 1)
            if getattr(self.c, key) >= self.confirm:
                if not self.net():
                    log.info("No internet — waiting instead of restarting"); return seen + " · no internet"
                self._recover("OBS says it is streaming but no data is going out" if stalled else "OBS stopped streaming")
            return seen
        self.c.not_streaming = self.c.stalled = 0

        # 3. OBS streams, but is the channel live on YouTube?
        if not self.check_yt:
            return seen
        if yt_state is None:
            # can't tell. While the channel was live before, leave it alone; after a failed recovery, try again after 30 checks
            self.c.yt_unknown += 1
            if self.was_live is False and self.c.yt_unknown >= 30 and self.net():
                self._recover("The live was offline and YouTube still can't be checked")
            return seen + " · YouTube not reachable, not counting"
        self.c.yt_unknown = 0
        if yt_state == "live" and vid:
            self.last_vid = vid
        if yt_state in ("offline", "upcoming") and self.last_vid and self.yt_video:
            # the channel page can lag or change; if the last live video still says live, the stream is fine
            if self.yt_video(self.last_vid) == "live":
                log.info("Channel page says %s, but video %s is still live — no action", yt_state, self.last_vid)
                yt_state, vid = "live", self.last_vid
        if yt_state == "live":
            if self.was_live is False:
                self.n.send(f"YouTube is live again ✅ ({vid or 'channel live'}).")
            self.was_live = True
            self.c.yt_offline = 0
            self.c.tries = 0
            return seen
        self.c.yt_offline += 1
        if self.c.yt_offline >= self.confirm:
            if not self.net():
                log.info("No internet — waiting"); return seen + " · no internet"
            self._recover(f"YouTube shows the channel as {yt_state}")
        return seen

    def run(self, interval):
        log.info("Version 2: stop, wait %s s, refresh, start", self.wait)
        self.n.send(f"started — watching OBS and {self.channel}/live every {interval} s.")
        while True:
            try:
                self.step()
            except Exception as e:  # never die
                log.exception("check failed: %s", e)
            # a problem was seen, or we wait for the live to come back: look every minute, whatever interval_sec says
            busy = (self.c.obs_down or self.c.not_streaming or self.c.stalled or self.c.yt_offline or self.c.yt_unknown
                    or self.clock() < self.quiet_until or (self.was_live is False and not self.hold_until))
            self.sleep(min(interval, 60) if busy else interval)


def main():
    ap = argparse.ArgumentParser(description="Keep OBS streaming and the YouTube live running.")
    ap.add_argument("--config", default=os.path.join(HERE, "watchdog.ini"))
    ap.add_argument("--check-once", action="store_true", help="check once, print, change nothing")
    ap.add_argument("--dry-run", action="store_true", help="run the loop but only log what it would do")
    ap.add_argument("--recover-now", action="store_true", help="stop, wait, refresh and start once, now (interrupts the live)")
    ap.add_argument("--test-telegram", action="store_true", help="send a test Telegram message and exit")
    ap.add_argument("--channel", help="override [youtube] channel, e.g. https://www.youtube.com/@addis4h")
    a = ap.parse_args()

    try:
        import obsws_python  # noqa: F401  (without it every check would look like "OBS crashed")
    except ImportError:
        print("The OBS library is missing for this Python (" + sys.executable + "). Install it with:\n"
              "  " + sys.executable + " -m pip install --user obsws-python requests\n"
              "If pip says 'externally-managed-environment', add --break-system-packages to that line.")
        sys.exit(2)
    cfg = load_config(a.config)
    if a.channel:
        cfg.set("youtube", "channel", a.channel)
    logfile = cfg.get("log", "file")
    if not os.path.isabs(logfile):
        logfile = os.path.join(HERE, logfile)
    handlers = [logging.StreamHandler(sys.stdout)]
    log_problem = None
    try:
        handlers.append(RotatingFileHandler(logfile, maxBytes=2_000_000, backupCount=3, encoding="utf-8"))
    except OSError as e:
        log_problem = (f"Can't write the log file {logfile} ({e.strerror}); logging to the screen only. "
                       f"If it was made with sudo, fix it with:  sudo chown -R $USER: {HERE}")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s  %(message)s", datefmt="%Y-%m-%d %H:%M:%S", handlers=handlers)
    if log_problem:
        log.warning(log_problem)
    # obsws-python logs every connection with the password in plain text: keep it out of the screen and the log
    for name in ("obsws_python", "obsws_python.baseclient", "websocket"):
        logging.getLogger(name).setLevel(logging.CRITICAL)      # errors are reported by this program in one line

    if not os.path.exists(a.config):
        log.warning("No config file at %s — using the defaults (copy watchdog.example.ini to watchdog.ini).", a.config)

    dry = a.dry_run or a.check_once
    obs, n = Obs(cfg, dry_run=dry), Notifier(cfg, dry_run=a.check_once)
    if a.test_telegram:
        if not (n.token and n.chat):
            print("Fill in [telegram] bot_token and chat_id in watchdog.ini first."); return 1
        n.send("test message — the watchdog can reach you."); return 0
    if a.check_once:
        st = obs.status()
        print(f"OBS      : {'reachable' if st.reachable else 'NOT reachable — ' + st.error}")
        if st.reachable:
            print(f"Streaming: {st.streaming}  reconnecting: {st.reconnecting}  sent: {st.bytes/1e6:.1f} MB  "
                  f"skipped frames: {st.skipped}/{st.total}")
        ch = cfg.get("youtube", "channel").rstrip("/")
        state, vid = youtube_state(ch)
        if state != "live":
            try:   # keep the page so it can be checked
                r = requests.get(ch + "/live", headers={"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"},
                                 cookies={"CONSENT": "YES+cb", "SOCS": "CAI"}, timeout=15)
                with open(os.path.join(HERE, "youtube_page.html"), "w", encoding="utf-8") as f:
                    f.write(r.text)
                print(f"           (page saved to youtube_page.html — it opened {r.url})")
            except (requests.RequestException, OSError):
                pass
        print(f"YouTube  : {state or 'could not reach YouTube'}{' — https://youtu.be/' + vid if vid else ''}")
        print(f"Internet : {'ok' if internet_ok() else 'NOT reachable'}")
        up = upload_test(samples=3, pause=1)
        print("Upload   : " + (f"{up[0]:.1f} Mbit/s (slowest {up[1]:.1f}, failed {up[2]})" if up else "could not be tested"))
        return 0

    if a.recover_now:
        ok = obs.recover(max(cfg.getint("check", "offline_wait_sec"), cfg.getint("check", "youtube_reset_sec")), net=internet_ok)
        print("Done: OBS is streaming. YouTube needs 1-3 minutes to show the live." if ok else "The stream did not start; see the lines above.")
        return 0 if ok else 1

    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    Watchdog(cfg, obs, n, yt_video=youtube_video_state, state_file=os.path.splitext(a.config)[0] + ".state.json").run(cfg.getint("check", "interval_sec"))


if __name__ == "__main__":
    sys.exit(main())
