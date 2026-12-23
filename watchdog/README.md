# Addis 4H stream watchdog

A small Python program for the Linux PC that runs OBS. Every minute it checks:

1. **OBS** – is it running, is it streaming, is data still going out? (through OBS's WebSocket)
2. **YouTube** – does your channel's `/live` page really show a live broadcast?

A problem has to show up **3 checks in a row** (about 3 minutes) before it does anything. Then:

| What it sees | What it does |
|---|---|
| YouTube is **not live**, OBS stopped streaming, or no data going out | 1. stops the stream, 2. keeps it off for **5 minutes**, 3. waits for the internet, 4. refreshes the browser sources, 5. starts the stream |
| Still not live after that | same again with 10 minutes; from the 3rd try OBS is closed and opened too |
| OBS closed, crashed or frozen | keeps the stream off for 5 minutes, then opens OBS, which goes live by itself |
| The live was lost **2 times in 3 hours** | **hold**: tests the upload speed, stays off for 2.5 hours, tests again, and goes live only if the internet is good (otherwise tests every 30 minutes) |
| YouTube page can't be loaded | not counted as a failure |

Why 5 minutes: in the log of 15-23 December 2026 only 8 of 762 restarts with a 2-minute pause brought the live back, but 8 of 11 with 3-4 minutes did.
Why the hold: every new broadcast sends a notification to your followers.

- To end a hold early, press **Start Streaming** in OBS.
- To do the five steps right now: `python3 obs_watchdog.py --recover-now` (this interrupts the live).
- All times can be changed in `watchdog.ini`, section `[check]`. See `watchdog.example.ini`. `youtube_reset_sec` is no longer needed.

## Setup (once)

1. **OBS WebSocket:** in OBS go to *Tools → WebSocket Server Settings*. Tick *Enable WebSocket server*, keep port **4455**, set a password, then click *Apply*.
2. **YouTube:** in YouTube Studio → *Go live* → *Stream*, use a **persistent stream key** and turn on **Auto-start** and **Auto-stop**. Then YouTube goes live again on its own when OBS reconnects. Without Auto-start, a restarted stream stays "ready" and never goes live.
3. **Install:**
   ```bash
   mkdir -p ~/addis4h-watchdog && cp obs_watchdog.py watchdog.example.ini ~/addis4h-watchdog/
   cd ~/addis4h-watchdog
   python3 -m pip install --user obsws-python requests   # add --break-system-packages if pip says externally-managed-environment
   python3 -c "import obsws_python; print('OBS library OK')"
   cp watchdog.example.ini watchdog.ini
   nano watchdog.ini                         # OBS password, your channel URL, optional Telegram
   ```
4. **Test while OBS is streaming:**
   ```bash
   python3 obs_watchdog.py --check-once      # one check: prints what OBS and YouTube report, changes nothing
   python3 obs_watchdog.py --test-telegram   # only if you set Telegram
   python3 obs_watchdog.py --dry-run         # full loop, only logs what it WOULD do (Ctrl+C to stop)
   ```
   You should see `OBS: streaming` and `YouTube: live`.
5. **Run it:** `python3 obs_watchdog.py`. Leave the terminal open, or set up autostart below.

## Start automatically after login

Use **one** of these:

- **Desktop autostart:** `cp addis4h-watchdog.desktop ~/.config/autostart/`
- **systemd user service** (restarts the watchdog too if it ever stops); see the comments in `addis4h-watchdog.service`.

OBS itself should also start at login with `--startstreaming`. If the watchdog finds OBS closed, it opens OBS itself.

## Notes

- If OBS is installed as a flatpak, use the flatpak `launch_cmd` line in `watchdog.ini`.
- Three channels (English, Arabic, Oromo…) on one PC means three OBS instances, each with its own WebSocket port. Run one watchdog per instance: `python3 obs_watchdog.py --config om.ini`.
- `watchdog.ini` holds your passwords. Keep it on the PC only.
- Tests: `python3 test_watchdog.py` runs 28 simulated cases (no OBS needed).
