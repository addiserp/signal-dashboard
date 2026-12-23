# Scenario tests with a fake OBS and a fake YouTube (no network, no real OBS needed): python3 test_watchdog.py
import logging, unittest
import obs_watchdog as W

class FakeObs:
    def __init__(self): self.reach, self.stream, self.bytes, self.actions, self.proc = True, True, 0, [], True; self.offs = []
    def status(self):
        if not self.reach: return W.ObsStatus(False, error="ConnectionRefusedError")
        if self.stream: self.bytes += 1000
        return W.ObsStatus(True, self.stream, False, self.bytes)
    def recover(self, wait, restart_obs=False, net=None, off_for=0):
        self.actions.append(("obs" if restart_obs else "stream", wait)); self.offs.append(off_for); self.reach = self.stream = self.proc = True; return True
    def running(self): return self.proc
    def go_off(self): self.actions.append("off"); self.stream = False

class Clock:
    def __init__(self): self.t = 0
    def __call__(self): return self.t

class Notes:
    def __init__(self): self.msgs = []
    def send(self, m): self.msgs.append(m)

def make(yt_states):
    cfg = W.load_config(None); obs, n, clock = FakeObs(), Notes(), Clock()
    it = iter(yt_states)
    def yt(_): s = next(it, "live"); return (s, "abcdefghijk" if s == "live" else None)
    w = W.Watchdog(cfg, obs, n, yt=yt, net=lambda: True, clock=clock, sleep=lambda s: None, speed=lambda: (20.0, 18.0, 0))
    def tick(k=1):
        for _ in range(k): w.step(); clock.t += 60
    return w, obs, n, tick

class T(unittest.TestCase):
    def test_healthy(self):
        w, obs, n, tick = make(["live"] * 10); tick(10); self.assertEqual(obs.actions, [])
    def test_short_blip_ignored(self):
        w, obs, n, tick = make(["live", "offline", "offline", "live", "live"]); tick(5); self.assertEqual(obs.actions, [])
    def test_youtube_down_restarts_stream_then_obs(self):
        w, obs, n, tick = make(["offline"] * 40)
        tick(3); self.assertEqual(obs.actions, [("stream", 300)])            # confirmed after 3 checks: 5 minutes off
        tick(3); self.assertEqual(len(obs.actions), 1)                       # grace period: no new action
        tick(3); self.assertEqual(obs.actions[1:], [("stream", 600)])        # 2nd try: 10 minutes
        tick(6); self.assertEqual(obs.actions[2:], [("obs", 600)])           # 3rd try: OBS too
        tick(6); self.assertEqual(obs.actions[3:], [("obs", 600)]); self.assertTrue(any("YouTube Studio" in m for m in n.msgs))
    def test_back_live_resets(self):
        w, obs, n, tick = make(["offline"] * 3 + ["live"] * 5)
        tick(8); self.assertEqual(obs.actions, [("stream", 300)]); self.assertEqual(w.c.tries, 0); self.assertTrue(any("live again" in m for m in n.msgs))
    def test_obs_not_streaming(self):
        w, obs, n, tick = make(["live"] * 10); obs.stream = False
        tick(2); self.assertEqual(obs.actions, []); tick(1); self.assertEqual(obs.actions, [("stream", 300)]); self.assertEqual(obs.offs, [120])     # the 2 minutes it was already off count
    def test_obs_crashed(self):
        w, obs, n, tick = make(["live"] * 10); obs.reach = False; obs.proc = False
        tick(3); self.assertEqual(obs.actions, [("obs", 300)]); self.assertTrue(any("not running" in m for m in n.msgs))
    def test_stalled_stream(self):
        w, obs, n, tick = make(["live"] * 10)
        tick(1); obs.status = lambda: W.ObsStatus(True, True, False, 5000)   # bytes stop growing
        tick(4); self.assertIn(("stream", 300), obs.actions)
    def test_obs_restart_limit(self):
        w, obs, n, tick = make(["live"] * 50); w.max_drops = 0
        def down(): obs.reach = obs.proc = False
        for _ in range(6): down(); tick(7)
        self.assertEqual(len([a for a in obs.actions if a[0] == "obs"]), 4)               # max 4 per hour
        self.assertTrue(any("already restarted" in m for m in n.msgs))
    def test_youtube_unreachable_not_counted(self):
        cfg = W.load_config(None); obs, n = FakeObs(), Notes()
        w = W.Watchdog(cfg, obs, n, yt=lambda _: (None, None), net=lambda: True, clock=lambda: 0, sleep=lambda s: None)
        for _ in range(6): w.step()
        self.assertEqual(obs.actions, [])
    def test_channel_page_lags_but_video_live(self):
        w, obs, n, tick = make(["live"] + ["offline"] * 6)
        w.yt_video = lambda vid: "live"
        tick(7); self.assertEqual(obs.actions, [])
        w.yt_video = lambda vid: "offline"
        w2, obs2, n2, tick2 = make(["live"] + ["offline"] * 3); w2.yt_video = lambda vid: "offline"
        tick2(4); self.assertEqual(obs2.actions, [("stream", 300)])
    def test_old_short_setting_is_ignored(self):
        cfg = W.load_config(None); cfg.set("check", "youtube_reset_sec", "120")
        self.assertEqual(W.Watchdog(cfg, FakeObs(), Notes()).wait, 300)
    def test_unknown_after_outage_tries_again(self):
        w, obs, n, tick = make(["offline"] * 3 + [None] * 60); tick(3); self.assertEqual(len(obs.actions), 1)
        tick(25); self.assertEqual(len(obs.actions), 1); tick(12); self.assertEqual(len(obs.actions), 2)
        w, obs, n, tick = make(["live"] + [None] * 60); tick(60); self.assertEqual(obs.actions, [])      # was live: leave it alone
    def test_long_interval_still_confirms_fast(self):
        w, obs, n, tick = make(["live", "offline", "offline", "offline", "live"]); naps = []
        def nap(s):
            naps.append(s)
            if len(naps) == 5: raise KeyboardInterrupt
        w.sleep = nap
        with self.assertRaises(KeyboardInterrupt): w.run(600)
        self.assertEqual(naps, [600, 60, 60, 60, 600])
    def test_token_never_in_log(self):
        cfg = W.load_config(None); cfg.set("telegram", "bot_token", "123:SECRET"); cfg.set("telegram", "chat_id", "1"); n = W.Notifier(cfg)
        real = W.requests.post
        def boom(url, **k): raise W.requests.ConnectionError("Max retries exceeded with url: " + url)
        W.requests.post = boom
        try:
            with self.assertLogs("watchdog", "INFO") as c: n.send("hi")
        finally: W.requests.post = real
        self.assertNotIn("SECRET", "\n".join(c.output))
    def lose(self, w, tick, times=2):       # the live comes and goes
        for _ in range(times): tick(1); w.yt = lambda _: ("offline", None); tick(3); w.yt = lambda _: ("live", "vid%08d" % len(w.drops)) if w.obs.stream else ("offline", None)
    def test_second_drop_starts_a_hold(self):
        w, obs, n, tick = make(["live"] * 99); self.lose(w, tick)
        self.assertEqual(obs.actions, [("stream", 300), "off"]); self.assertIn("20.0 Mbit/s", n.msgs[-1])
        tick(140); self.assertEqual(len(obs.actions), 2)                        # 2 h 20 min: still quiet, no notification for followers
        tick(15); self.assertEqual(obs.actions[2:], [("stream", 0)]); self.assertIn("going live", " ".join(n.msgs))
        w.yt = lambda _: ("live", "new00000000"); tick(3); w.yt = lambda _: ("offline", None); tick(3)
        self.assertEqual(obs.actions[3:], ["off"])                              # drops again right away: straight back to the hold
    def test_weak_internet_extends_the_hold(self):
        w, obs, n, tick = make(["live"] * 99); w.speed = lambda: (1.0, 0.2, 2); self.lose(w, tick); self.assertIn("too weak", n.msgs[-1])
        tick(150 + 70); self.assertEqual(obs.actions[-1], "off"); self.assertEqual(sum("still too weak" in m for m in n.msgs), 1)     # one message, not one every 30 min
        w.speed = lambda: (12.0, 10.0, 0); tick(31); self.assertEqual(obs.actions[-1], ("stream", 0))
    def test_speed_test_impossible_still_goes_live(self):
        w, obs, n, tick = make(["live"] * 99); w.speed = lambda: None; self.lose(w, tick); tick(152); self.assertEqual(obs.actions[-1], ("stream", 0))
    def test_start_by_hand_ends_the_hold(self):
        w, obs, n, tick = make(["live"] * 99); self.lose(w, tick); tick(10); obs.stream = True; tick(2)
        self.assertEqual(w.hold_until, 0); self.assertTrue(any("by hand" in m for m in n.msgs)); self.assertEqual(obs.actions[-1], "off")
    def test_two_drops_far_apart_no_hold(self):
        w, obs, n, tick = make([]); self.lose(w, tick, 1); tick(200); self.lose(w, tick, 1); self.assertEqual(obs.actions, [("stream", 300)] * 2)
    def test_failed_tries_are_not_drops(self):
        w, obs, n, tick = make(["live"] + ["offline"] * 60); tick(40); self.assertEqual(len(w.drops), 1); self.assertNotIn("off", obs.actions)
    def test_hold_survives_a_restart(self):
        import tempfile, os
        f = os.path.join(tempfile.mkdtemp(), "s.json"); w, obs, n, tick = make(["live"] * 99); w.state_file = f; self.lose(w, tick)
        w2 = W.Watchdog(W.load_config(None), obs, n, clock=w.clock, state_file=f); self.assertEqual((w2.hold_until, w2.drops), (w.hold_until, w.drops)); self.assertGreater(w2.hold_until, 0)
    def test_needed_speed_follows_obs(self):
        w, obs, n, tick = make(["live"] * 99); obs.status = lambda: W.ObsStatus(True, True, False, int(w.clock() * 4e6 / 8)); tick(4)
        self.assertAlmostEqual(w.bitrate, 4.0, 1); self.assertTrue(w._internet()[0]); w.speed = lambda: (5.0, 4.5, 0); self.assertFalse(w._internet()[0])
    def test_parse_pages(self):
        live = '<link rel="canonical" href="https://www.youtube.com/watch?v=JtWHMOn-n-c">..."isLiveNow":true...'
        up = '<link rel="canonical" href="https://www.youtube.com/watch?v=AAAAAAAAAAA">"isUpcoming":true'
        off = '<link rel="canonical" href="https://www.youtube.com/@addis4h"> channel page'
        self.assertEqual(W.parse_live_page(live), ("live", "JtWHMOn-n-c"))
        self.assertEqual(W.parse_live_page(up)[0], "upcoming")
        self.assertEqual(W.parse_live_page(off), ("offline", None))
        # real page seen from a datacenter: bot check in the player, but the live view counter is there
        counter = ('"currentVideoEndpoint":{"clickTrackingParams":"x","watchEndpoint":{"videoId":"RbZ8HMdZol8"}}'
                   '"viewCount":{"runs":[{"text":"1 watching now"}]},"isLive":true,"extraShortViewCount":{}'
                   '"playabilityStatus":{"status":"LOGIN_REQUIRED","reason":"Sign in to confirm you\u2019re not a bot"}')
        self.assertEqual(W.parse_live_page(counter), ("live", "RbZ8HMdZol8"))
        bot = '"playabilityStatus":{"status":"LOGIN_REQUIRED","reason":"Sign in to confirm you\u2019re not a bot"}'
        self.assertEqual(W.parse_live_page(bot)[0], None)

# The real Obs class against a simulated OBS and a YouTube that behaves like the log of 15-23 Dec 2026:
# it only opens a new broadcast when the stream was off for at least 3 minutes.
class SimTime:
    def __init__(self): self.t = 1000.0
    def time(self): return self.t
    def sleep(self, s): self.t += s
class Sim:
    def __init__(self, stuck=False, autostart_at=None):
        self.on, self.since_off, self.live, self.log, self.stuck, self.auto = True, None, False, [], stuck, autostart_at
        self.T = SimTime(); self.open = True
    def tick(self):
        if self.auto and not self.on and self.T.t - self.since_off >= self.auto: self.auto = None; self.go("auto")
    def go(self, why):
        self.log.append((why, round(self.T.t - self.since_off))); self.live = self.T.t - self.since_off >= 180; self.on = True
    def client(self):
        sim = self
        if not sim.open: raise ConnectionRefusedError("closed")
        class C:
            def disconnect(self): pass
            def get_stream_status(self):
                sim.tick(); return type("S", (), dict(output_active=sim.on, output_reconnecting=False, output_bytes=int(sim.T.t), output_skipped_frames=0, output_total_frames=0))
            def stop_stream(self):
                if not sim.stuck and sim.on: sim.on = False; sim.since_off = sim.T.t; sim.log.append(("stop", 0))
            def start_stream(self):
                if sim.on: raise RuntimeError("code 500")
                sim.go("start")
            def get_input_list(self, kind): return type("L", (), dict(inputs=[{"inputName": "Live"}] if kind == "browser_source" else []))
            def press_input_properties_button(self, n, b): sim.log.append(("refresh " + n + " " + b, 0))
        return C()
def real_obs(sim):
    o = W.Obs(W.load_config(None)); o._client = sim.client; o.running = lambda: sim.open
    def close(): sim.open = sim.on = False; sim.since_off = sim.T.t; sim.log.append(("close", 0))
    def launch(): sim.open = True; sim.go("open OBS"); return True
    o.close_obs, o.open_obs = close, launch; return o
class Recovery(unittest.TestCase):
    def setUp(self): self.real = W.time
    def tearDown(self): W.time = self.real
    def go(self, sim, *a, **k): W.time = sim.T; return real_obs(sim).recover(*a, **k)
    def test_five_steps_in_order(self):
        s = Sim(); self.assertTrue(self.go(s, 300)); self.assertEqual([x[0] for x in s.log], ["stop", "refresh Live refreshnocache", "start"])
        self.assertGreaterEqual(s.log[-1][1], 300); self.assertTrue(s.live)
    def test_two_minutes_would_fail(self):
        s = Sim(); self.go(s, 120); self.assertFalse(s.live)
    def test_obs_starting_early_is_stopped_again(self):
        s = Sim(autostart_at=60); self.go(s, 300); self.assertEqual([x[0] for x in s.log], ["stop", "auto", "stop", "refresh Live refreshnocache", "start"]); self.assertTrue(s.live)
    def test_stuck_stream_closes_obs(self):
        s = Sim(stuck=True); self.go(s, 300); self.assertEqual([x[0] for x in s.log], ["close", "open OBS"]); self.assertTrue(s.live)
    def test_waits_for_internet(self):
        s = Sim(); t0 = s.T.t; self.go(s, 300, net=lambda: s.T.t > t0 + 1500); self.assertGreaterEqual(s.log[-1][1], 1490); self.assertTrue(s.live)

if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING); unittest.main(verbosity=2)
