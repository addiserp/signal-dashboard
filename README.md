# Addis 4H

The one backtested system (Donchian 4H breakout) with paper-trading log and position calculator, plus technical signals (TradingView), top-down trend rays, BOS/CHoCH, order blocks, HTF liquidity, FVG, volume and Fibonacci for BTC, ETH, gold, SPCX, ZEC, HYPE and NEAR.

- `docs/` – installable web app (PWA). Turn on GitHub Pages (Settings → Pages → Branch `main`, folder `/docs`) to host it, then open the link on your phone and choose **Install app** / **Add to Home Screen**.
- Android app (WebView) – the rest of this repository. GitHub Actions builds `Addis-4H.apk` on every push: **Actions → Build Android APK → latest run → Artifacts**.

- `alerts/` – Telegram alerts for the 4H system (Donchian breakout + Trend lines + Volume + Oscillators, since 28 Nov 2026; buys above the 50-day average and — for crypto — sells below it, ⭐ A+ when the 1D structure agrees), checked every 15 minutes, with a live paper-trading scorecard. Setup: [alerts/README.md](alerts/README.md).
- **APK updates without uninstalling:** add the signing key once — see [SIGNING.md](SIGNING.md).

To update the dashboard, replace `docs/index.html` and `app/src/main/assets/index.html` with the new version.

- **YouTube live:** a 1920×1080 broadcast view (`?live=1`) with the chart, DXY, the addis-4H Signals panel, a marquee and signal banners — see [LIVE.md](LIVE.md).

Not financial advice.

## 📊 Market grade tab (version 49+)
A 0–100 **Bitcoin Daily Market Grade** from seven parts (trend 25%, flows 20%, derivatives & sentiment 15%, macro 15%,
momentum 10%, cycle 10%, event risk 5%), with grade bands A–F that say which signals to take and at what size.
- Engine: `grade/grade-core.js` (point rules) · tab: `grade/grade-view.js` · after editing either, run
  `python3 tools/add_grade.py docs/index.html` and copy `docs/index.html` to `app/src/main/assets/`.
- The app fetches Binance, Fear & Greed and DefiLlama live. The **Daily Market Grade data** workflow
  (`.github/workflows/grade-data.yml`, 00:25 UTC) adds Yahoo macro (DXY, 10Y, QQQ, VIX), CoinMetrics MVRV and Farside ETF flows,
  and stores the history in `docs/grade-inputs.json` and `docs/grade-history.json`.
- Hand-entered inputs (next FOMC pricing, exchange netflow, events, fallbacks): edit `grade/manual.json` on GitHub —
  the workflow re-scores right after you commit.

## 🔔 Phone notifications (Android app, version 48+)
Analysis tab → **🔔 Phone notifications**: tick the symbols, switch **Notify me** on. The app checks them every hour in the
background (Android WorkManager runs `assets/bg.html` — the same signal engine, no charts — in a hidden WebView) and
notifies each new addis-4H signal once. `bg.html` is generated from `index.html`: `python3 tools/make_bg.py docs/index.html docs/bg.html`
(copy it to `app/src/main/assets/` too).
