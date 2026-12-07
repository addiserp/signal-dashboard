# Daily market Short (YouTube Shorts + TikTok)

`make_short.py` turns the day's content into:
- `<slug>-short-youtube.mp4` (ends with a **Subscribe** card) and `<slug>-short-tiktok.mp4` (ends with **Follow us**), 1080×1920, ~50 s,
  with an optional AI voiceover (deep warm female) and original background music (`bull`, `bear` or `neutral`, made by `music.py`),
- `<slug>-thumbnail-youtube.png` (1280×720) and `<slug>-cover-tiktok.png` (1080×1920),
- `<slug>-sheet.png` (all scenes side by side, to check before sending).

## Schedule

- **Monday — weekly recap** (the routine below), kept short: ~30 s, one main story, 3 scenes (news · Bitcoin · addis-4H Signals), in **English and Amharic** (next section).
- **Tuesday–Sunday — 4H Scan** (optional, not scheduled for now): which markets are closest to an addis-4H Signal, and an honest review of the past 24 h.

## Amharic version (every recap is made in English + Amharic)

1. Copy the English spec to `spec-am.json`: set `"lang": "am"`, `"slug": "<slug>-am"` (English: `<slug>-en`), `"day": "ሰኞ"`,
   `"date": "14 ዲሴምበር 2026"`, and translate every title/sub/pill/caption/voice/thumb text to Amharic. Keep prices, %, levels and the
   check names (Breakout · Trend lines · Volume · Oscillators — as on the Live panel) exactly as in English. Voice lines: numbers as
   Amharic words ("አርባ ስድስት ሺህ ዘጠኝ መቶ"), hook ≤ ~4 s. The badge and end card switch to Amharic automatically (`lang`), and
   Amharic text uses the bundled Noto Sans Ethiopic font (`fonts/`).
2. Voice (Microsoft neural, female `am-ET-MekdesNeural`): `python3 shorts/voice.py spec-am.json > lines.json`, then
   `gh api -X POST repos/addiserp/signal-dashboard/actions/workflows/voice.yml/dispatches -f ref=main -f "inputs[lines]=$(cat lines.json)"`;
   when it is done: `git fetch origin +refs/heads/voice:refs/remotes/origin/voice && git archive refs/remotes/origin/voice | tar -x -C VOICE_DIR`.
3. Build: `python3 shorts/make_short.py spec-am.json SNAPS_DIR OUT_DIR --voice-dir VOICE_DIR --mood <same as English>`.
4. Post each language separately: push the English files + meta.json to `shorts` and run Post Short; then push the Amharic files +
   their meta.json (Amharic title/caption, `#Amharic #Ethiopia` tags) and run Post Short again — a new upload, not a rerun.

## 4H Scan Short (Tue–Sun)

1. **Scan:** run the **4H scan** workflow (`gh api -X POST repos/addiserp/signal-dashboard/actions/workflows/scan.yml/dispatches -f ref=main`).
   `shorts/scan.mjs` uses the same engine and rule as the Live page and the Telegram alerts (`alerts/dfilters.js`, `alerts/config.json`)
   on 10 coins (Binance), gold (PAXGUSDT, 200-day, buys only) and 8 US stocks/ETFs (Yahoo, US-session 4H, buys only). For each it
   scores the last day of closed 4H candles: n/4 = Breakout + Trend lines + Volume + Oscillators on the side the 50-day average allows,
   ⭐ A+ when the 1D Structure agrees, the level the next 4H candle must close beyond, and the signals / stop-outs / open trades of the
   past 24 h, plus the paper results of the live symbols (BTC, ETH, ZEC, gold). The log prints one line per symbol; `scan.json` goes to the **`scan`** branch.
   Fetch: `git fetch origin +refs/heads/scan:refs/remotes/origin/scan && git show refs/remotes/origin/scan:scan.json > scan.json`
2. **Spec + charts:** `python3 shorts/scan_short.py scan.json OUT_DIR` → `OUT_DIR/scan-spec.json` and the chart images (every number comes
   from scan.json; numbers in the voice are written as words). Wording is a **watchlist** ("needs a 4H close above X"), never "buy now".
   Symbols not in the live alerts are marked "scan only".
3. **Build:** `python3 shorts/make_short.py OUT_DIR/scan-spec.json EMPTY_DIR OUT_DIR --voice --mood <mood in the spec>` (~30–40 s).
4. **Check and post** exactly like steps 5–6 below (meta.json title like `4H SCAN · SOL 3/4 · Tue 8 Dec 2026 | Addis 4H #Shorts`).

## The weekly recap (Monday)

1. **Real charts:** run the **Chart snapshots** workflow (Actions → Chart snapshots → Run workflow, or
   `gh api -X POST repos/addiserp/signal-dashboard/actions/workflows/snapshot.yml/dispatches -f ref=main`).
   It opens the Live page on GitHub's servers with real Binance data and saves screenshots to the **`snaps`** branch
   (`BTCUSDT-4h.jpg`, `PAXGUSDT-4h.jpg` = gold, `ETHUSDT-4h.jpg`, `SOLUSDT-4h.jpg`, `BTCUSDT-1h.jpg`). The run log prints each
   symbol's price, 24h change, addis-4H Signals status and levels — use those numbers in the spec.
   Fetch: `git fetch origin +refs/heads/snaps:refs/remotes/origin/snaps && git archive refs/remotes/origin/snaps | tar -x -C SNAPS_DIR`
2. **News:** search today's Bitcoin, gold and US-stock headlines (2–3 reliable sources, note them for the caption).
3. **Spec:** copy `example-spec.json`, change `slug`, `day`, `date`, the hook, scenes and thumbnail. Scene types:
   `news` (optional `image` such as `BTCUSDT-4h-dxy`), `asset` (`price`, `change`, `up`, `chart`, `levels`), `system`
   (`image` such as `BTCUSDT-4h-sys`: the addis-4H Signals panel — show wins *and* losses honestly), `text`.
   Keep 5–6 scenes, short lines, facts with their source in `src`. Always keep "NOT FINANCIAL ADVICE" (built in).
   Give the hook and every scene a `"voice"` line (spoken text; hook ≤ ~3.5 s, scenes 1–2 short sentences, write numbers
   as words, e.g. "sixty thousand six hundred", and "P M I" / "G D P" for acronyms). Set `"mood"`: `bull` (market up),
   `bear` (market down) or `neutral` (sideways/mixed).
   **Weekends** (Sat/Sun): gold and US stocks are closed — crypto-only edition, ending with a week-ahead calendar scene.
4. **Build:** `pip install kokoro-onnx soundfile scipy --break-system-packages` (once), then
   `python3 shorts/make_short.py spec.json SNAPS_DIR OUT_DIR --voice --mood bull|bear|neutral`
   (the TTS model, ~120 MB, downloads to `~/.cache/addis-tts` on first use; `--music track.mp3` uses your own track instead).
5. **Check** `<slug>-sheet.png` and one frame of the video, then deliver the four files with a ready caption.
6. **Post (automatic, free):** push the four files plus `meta.json` to the **`shorts`** branch (replacing the previous day),
   then run the **Post Short** workflow (`.github/workflows/post-short.yml`). It uploads the Short to YouTube (with the
   thumbnail) and TikTok using `post_short.py`. `meta.json`:
   `{"slug": "...", "title": "BTC BOUNCES · Thu 26 Nov 2026 | Addis 4H #Shorts", "caption": "... #Addis4H ... Not financial advice", "sources": ["https://..."], "tags": ["bitcoin", "gold"]}`
   ```
   cd OUT_DIR && git init -q -b shorts && cp ../meta.json . && git add *.mp4 *-thumbnail-youtube.png *-cover-tiktok.png meta.json \
     && git commit -qm "short SLUG" && git push -fq https://github.com/addiserp/signal-dashboard HEAD:refs/heads/shorts
   ```

## One-time setup for auto-posting (no fees)

Both platforms keep API uploads **private** until they have reviewed the app (the reviews are free). Until then, make
each post public with one tap in YouTube Studio / the TikTok app. A platform without its secrets is simply skipped.

**YouTube**
1. console.cloud.google.com → new project → enable **YouTube Data API v3**.
2. OAuth consent screen: External, add yourself, then **Publish app** ("In production"). In "Testing" mode the token stops working after 7 days.
3. Credentials → Create OAuth client ID → **Desktop app**. Note the client ID and secret.
4. On your computer: `python3 shorts/get_tokens.py youtube CLIENT_ID CLIENT_SECRET` (sign in with the Addis 4H channel's account; ignore the "unverified app" warning, it's your own app).
5. Repo secrets: `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`.
6. To post publicly without the manual tap: submit the free YouTube API audit form (search "YouTube API Services audit and quota extension form").
   Custom thumbnails need a verified channel (youtube.com/verify).

**TikTok**
1. developers.tiktok.com → Manage apps → create an app; add **Login Kit** and **Content Posting API** (turn on Direct Post); scopes `user.info.basic`, `video.publish`.
2. Redirect URI: `https://addiserp.github.io/signal-dashboard/`.
3. On your computer: `python3 shorts/get_tokens.py tiktok CLIENT_KEY CLIENT_SECRET`, approve, paste back the address you land on.
4. Repo secrets: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `TIKTOK_REFRESH_TOKEN` (valid about a year — rerun step 3 when it expires).
5. Submit the app for review; once approved, set the repo **variable** `TIKTOK_PRIVACY` = `PUBLIC_TO_EVERYONE`.
