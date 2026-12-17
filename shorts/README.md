# Daily market Short (YouTube Shorts + TikTok)

`make_short.py` turns the day's content into:
- `<slug>-short-youtube.mp4` (ends with a **Subscribe** card) and `<slug>-short-tiktok.mp4` (ends with **Follow us**), 1080×1920, ~50 s,
  with an optional AI voiceover (deep warm female) and original background music (`bull`, `bear` or `neutral`, made by `music.py`),
- `<slug>-thumbnail-youtube.png` (1280×720) and `<slug>-cover-tiktok.png` (1080×1920),
- `<slug>-sheet.png` (all scenes side by side, to check before sending).

## Schedule

- **Monday–Saturday — 4H Scan Short** (~55 s) in **English and Amharic**: which markets are closest to an addis-4H Signal, the
  past 24 h honestly (wins and losses), and the 4 checks. Saturday is crypto only (gold and US stocks are closed).
- **Sunday — weekly video** (5–7 min, 16:9 for YouTube + a framed vertical version for TikTok) in **English and Amharic**:
  the past week and the week ahead.
- Voices: English = Kokoro (deep warm female, built in); Amharic = **Meta MMS-TTS `facebook/mms-tts-amh` (male, seed 7)** — the
  voice of the quantum-vs-bitcoin explainer — made by the **Voice-over** workflow (`voice.yml`, engine `mms`).
- The short **Monday recap** routine further below is kept for reference (not scheduled).

## Amharic voice (Voice-over workflow)

`python3 shorts/voice.py SPEC.json > lines.json` (works for Short specs and weekly specs), then
`gh api -X POST repos/addiserp/signal-dashboard/actions/workflows/voice.yml/dispatches -f ref=main -f "inputs[lines]=$(cat lines.json)"`
(engine `mms` by default; `-f inputs[engine]=edge -f inputs[voice]=am-ET-MekdesNeural` for the Microsoft female voice). The run takes
~3–8 min (it installs the model); when it is done: `git fetch origin +refs/heads/voice:refs/remotes/origin/voice && git archive refs/remotes/origin/voice | tar -x -C VOICE_DIR`.
Amharic voice lines: numbers as Amharic words ("አርባ ስድስት ሺህ ዘጠኝ መቶ"), "4H" as "ፎር ኤች", "R" as "አር", check names as
ብሬክአውት · ትሬንድ ላይንስ · ቮሊዩም · ኦሲሌተርስ (on screen they stay in English, as on the Live panel). Only Ethiopic script in voice lines.
Amharic screens: `"lang": "am"` switches the badge and end card; the bundled Noto Sans Ethiopic font renders the text.
Post each language separately: push one language's files + its meta.json to `shorts`, run Post Short, then the other — a new upload, not a rerun.

## 4H Scan Short (Mon–Sat, English + Amharic)

1. **Scan:** run the **4H scan** workflow (`gh api -X POST repos/addiserp/signal-dashboard/actions/workflows/scan.yml/dispatches -f ref=main`;
   Saturday: add `-f inputs[stocks]=none -f inputs[gold]=0` for crypto only).
   `shorts/scan.mjs` uses the same engine and rule as the Live page and the Telegram alerts (`alerts/dfilters.js`, `alerts/config.json`)
   on 10 coins (Binance), gold (PAXGUSDT, 200-day, buys only) and 8 US stocks/ETFs (Yahoo, US-session 4H, buys only). For each it
   scores the last day of closed 4H candles: n/4 = Breakout + Trend lines + Volume + Oscillators on the side the 50-day average allows,
   ⭐ A+ when the 1D Structure agrees, the level the next 4H candle must close beyond, the signals / stop-outs / open trades of the
   past 24 h (and 7 days), 24 h and 7-day change, plus the paper results of the live symbols (BTC, ETH, ZEC, gold). The log prints one
   line per symbol; `scan.json` goes to the **`scan`** branch.
   Fetch: `git fetch origin +refs/heads/scan:refs/remotes/origin/scan && git show refs/remotes/origin/scan:scan.json > scan.json`
2. **Specs + charts:** `python3 shorts/scan_short.py scan.json OUT_DIR` → `OUT_DIR/scan-spec-en.json`, `OUT_DIR/scan-spec-am.json` and the
   chart images (every number comes from scan.json; voice numbers as words — Amharic words in the Amharic spec). Wording is a
   **watchlist** ("needs a 4H close above X"), never "buy now". Symbols not in the live alerts are marked "scan only".
3. **Amharic voice:** `python3 shorts/voice.py OUT_DIR/scan-spec-am.json > lines.json` → Voice-over workflow (above) → VOICE_DIR.
4. **Build:** `python3 shorts/make_short.py OUT_DIR/scan-spec-en.json EMPTY_DIR OUT_DIR --voice --mood <mood>` and
   `python3 shorts/make_short.py OUT_DIR/scan-spec-am.json EMPTY_DIR OUT_DIR --voice-dir VOICE_DIR --mood <mood>` (~55–65 s each).
5. **Check and post** each language (titles like `4H SCAN · ETH 2/4 · Tue 8 Dec 2026 | Addis 4H #Shorts` /
   `4H ስካን · ETH 2/4 · ማክሰኞ 8 ዲሴምበር 2026 | Addis 4H #Shorts`).

## Sunday weekly video (5–7 min, English + Amharic)

1. Run the **4H scan** (full universe: gold and stocks show the week to Friday's close) and the **Chart snapshots** workflow; fetch both.
2. Research the past week (Bitcoin, gold, US stocks, Fed/macro — numbers with sources) and next week's calendar (Fed speakers, data
   releases such as CPI/PCE/jobs, big earnings, crypto events).
3. Write `weekly-en.json` from `example-weekly-spec.json`: 14–20 slides, ~800–950 spoken words in total (5–7 min), chapters:
   Intro · Past week (table of the week: price + 7-day change + 50/200-day side from scan.json) · Bitcoin · Gold · Stocks · Altcoins ·
   addis-4H Signals (the week's signals and stop-outs with R from `weekEvents`, paper results) · Setups for next week (closest to a
   signal from the scan) · Next week (calendar) · end slide (added automatically). Images: `W-<SYMBOL>` (daily, from --scan),
   `SCAN-<SYMBOL>` (4H), `<NAME>-chart` / `<NAME>-dxy` (from --snaps). Translate to `weekly-am.json` (`"lang": "am"`).
4. Build: `python3 shorts/make_weekly.py weekly-en.json OUT_DIR --scan scan.json --snaps SNAPS_DIR` and, after the Voice-over run,
   `python3 shorts/make_weekly.py weekly-am.json OUT_DIR --scan scan.json --snaps SNAPS_DIR --voice-dir VOICE_DIR`.
   Output per language: `<slug>-youtube.mp4` (1920×1080), `<slug>-tiktok.mp4` (vertical frame), thumbnail, cover, sheet, chapters.txt.
5. Post with meta.json `"long": true, "duration": <seconds>` (title without #Shorts; caption starts with the chapters list).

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

7. **Telegram copy (for manual upload):** after posting, Post Short also sends the four files (as files, original quality) and the
   title + caption to your Telegram bot (`shorts/send_telegram.sh`, the alerts bot `TELEGRAM_BOT_TOKEN`). Recipient: the
   `TELEGRAM_UPLOAD_CHAT_ID` secret if set, else the FIRST id in `TELEGRAM_CHAT_ID` — never the whole alert list. Resend by hand:
   Actions → **Send Short to Telegram** (`send-telegram.yml`), which never posts to YouTube or TikTok.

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
