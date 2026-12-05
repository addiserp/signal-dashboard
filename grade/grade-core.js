// Daily Market Grade for Bitcoin (0–100), from the "Bitcoin Market Study & Daily Market Grade" doc.
// Seven parts, each scored 0–100 by fixed point rules, split into two numbers (rules v3, Dec 2026):
//   DIRECTION GRADE (filters signals): Trend 30% · Flows 25% · Macro 20% · Momentum 15% · Event risk 10%
//   BOTTOM SCORE (how washed-out / cheap; never allows a long by itself): Derivatives & sentiment 50% · Cycle 50%
//   CRASH BRAKE: a daily close 8%+ down, or 15%+ down over 7 days (or live price 8%+ under the last close) caps the
//   direction grade at 20 (F) for that day and the next 3.
// Rules v2 (Dec 2026): continuous scores — clamp + linear interpolation — so the grade moves smoothly instead of jumping.
// An input we have no data for earns half of its points and is flagged, so a missing feed never swings the grade.
// Used by the dashboard (Grade tab) and by grade/collect.mjs (daily GitHub job that stores the history).
(function (root) {
  "use strict";

  const WEIGHTS = { trend: 30, flows: 25, macro: 20, momentum: 15, events: 10 };          // direction grade
  const BOTTOM_WEIGHTS = { deriv: 50, cycle: 50 };                                         // bottom score
  const BRAKE = { day: -8, week: -15, days: 3, cap: 20 };
  const NAMES = {
    trend: "Trend", flows: "Flows", deriv: "Derivatives & sentiment", macro: "Macro",
    momentum: "Momentum", cycle: "Cycle position", events: "Event risk",
  };
  const BANDS = [
    { min: 81, letter: "A", label: "Strong bullish", use: "Take longs at full size; ignore short signals" },
    { min: 61, letter: "B", label: "Bullish", use: "Take longs; shorts only at reduced size" },
    { min: 41, letter: "C", label: "Neutral", use: "Both sides at half size; prefer range trades" },
    { min: 21, letter: "D", label: "Bearish", use: "Shorts favoured; longs only if the grade rose 15+ points in 7 days" },
    { min: 0, letter: "F", label: "Strong bearish", use: "Shorts only; no new longs" },
  ];

  const ok = (x) => x !== null && x !== undefined && Number.isFinite(+x);
  const fmt = (x, d = 0) => (ok(x) ? (+x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }) : "—");
  const pct = (x, d = 1) => (ok(x) ? (x > 0 ? "+" : "") + (+x).toFixed(d) + "%" : "—");
  const usdM = (x) => (ok(x) ? (x < 0 ? "−$" : "+$") + fmt(Math.abs(x) / 1e6, 0) + "M" : "—");

  // ---------- indicators ----------
  function sma(a, n, end = a.length) {
    if (end < n) return null;
    let s = 0; for (let i = end - n; i < end; i++) s += a[i];
    return s / n;
  }
  function rsiSeries(c, n = 14) {
    const out = new Array(c.length).fill(null);
    if (c.length <= n) return out;
    let g = 0, l = 0;
    for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d > 0) g += d; else l -= d; }
    g /= n; l /= n;
    out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    for (let i = n + 1; i < c.length; i++) {
      const d = c[i] - c[i - 1];
      g = (g * (n - 1) + Math.max(d, 0)) / n;
      l = (l * (n - 1) + Math.max(-d, 0)) / n;
      out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    return out;
  }
  function meanSd(a) {
    const m = a.reduce((s, x) => s + x, 0) / a.length;
    const v = a.reduce((s, x) => s + (x - m) * (x - m), 0) / Math.max(1, a.length - 1);
    return { m, sd: Math.sqrt(v) };
  }

  // ---------- inputs from raw data ----------
  // daily / weekly: CLOSED candles {t (sec), h, c}, oldest first
  function fromCandles(daily, weekly) {
    const I = {};
    if (daily && daily.length > 60) {
      const c = daily.map((k) => k.c), n = c.length;
      I.date = new Date(daily[n - 1].t * 1000).toISOString().slice(0, 10);
      I.price = c[n - 1];
      I.ma50 = sma(c, 50); I.ma200 = sma(c, 200);
      I.ma50Prev = sma(c, 50, n - 7);                       // 50-day MA 7 days ago
      I.priceChg7d = n > 7 ? (c[n - 1] / c[n - 8] - 1) * 100 : null;
      const r = rsiSeries(c);
      I.rsiD = r[n - 1]; I.rsiD3 = r[n - 4];
      I.chg1d = (c[n - 1] / c[n - 2] - 1) * 100;
      I.chg7d = n > 7 ? (c[n - 1] / c[n - 8] - 1) * 100 : null;
      // crash brake: any trigger day within the last BRAKE.days + 1 closes (today included)
      for (let j = n - 1; j >= Math.max(8, n - 1 - BRAKE.days); j--) {
        const d1 = (c[j] / c[j - 1] - 1) * 100, d7 = (c[j] / c[j - 7] - 1) * 100;
        if (d1 <= BRAKE.day || d7 <= BRAKE.week) {
          I.brakeDay = new Date(daily[j].t * 1000).toISOString().slice(0, 10);
          I.brakeWhy = d1 <= BRAKE.day ? `daily close ${d1.toFixed(1)}%` : `7 days ${d7.toFixed(1)}%`;
          break;
        }
      }
    }
    if (weekly && weekly.length > 20) {
      const c = weekly.map((k) => k.c), n = c.length;
      I.ma200w = sma(c, 200);
      const r = rsiSeries(c);
      I.rsiW = r[n - 1];
      // consecutive higher (+) or lower (−) weekly closes
      let k = 0; const up = c[n - 1] > c[n - 2];
      for (let i = n - 1; i > 0 && (up ? c[i] > c[i - 1] : c[i] < c[i - 1]); i--) k++;
      I.weekStreak = up ? k : -k;
    }
    // all-time high: weekly history finds the week, daily history the exact day when it reaches back that far
    const all = [].concat(weekly || [], daily || []);
    if (all.length) {
      let best = null;
      for (const k of weekly || []) if (!best || k.h > best.h) best = k;
      for (const k of daily || []) if (best && k.h >= best.h) best = k;
      if (best) {
        I.ath = best.h; I.athDate = new Date(best.t * 1000).toISOString().slice(0, 10);
        const last = (daily && daily.length ? daily : weekly)[(daily && daily.length ? daily : weekly).length - 1].t;
        I.daysSinceAth = Math.round((last - best.t) / 86400);
      }
    }
    return I;
  }
  // funding: [{fundingTime (ms), fundingRate}] 8-hour settlements, oldest first
  function fundingZ(rows) {
    if (!rows || rows.length < 40) return null;
    const f = rows.map((x) => +x.fundingRate);
    const roll = []; for (let i = 2; i < f.length; i++) roll.push((f[i] + f[i - 1] + f[i - 2]) / 3);
    const win = roll.slice(-270), { m, sd } = meanSd(win);
    const cur = roll[roll.length - 1];
    return { z: sd > 0 ? (cur - m) / sd : 0, daily: cur * 3 * 100 };   // daily funding in %
  }

  // ---------- scoring ----------
  function item(label, max, pts, value) {
    const known = pts !== null && pts !== undefined;
    return { label, max, pts: known ? pts : max / 2, value, known };
  }
  function band(x, rules) { for (const [test, p] of rules) if (test(x)) return p; return 0; }

  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const r1 = (x) => Math.round(x * 10) / 10;

  function score(I, opts = {}) {
    const now = opts.now ? new Date(opts.now) : new Date();
    const P = {};
    const has = (...k) => k.every((x) => ok(I[x]));

    // 1. Trend: >50d 30 · >200d 25 · >200w 20 · 50d MA up vs 7 days ago 10 · weekly streak clamp(7.5 + 2.5×streak, 0, 15)
    P.trend = [
      item("Price above 50-day MA", 30, has("price", "ma50") ? (I.price > I.ma50 ? 30 : 0) : null, `${fmt(I.price)} vs ${fmt(I.ma50)}`),
      item("Price above 200-day MA", 25, has("price", "ma200") ? (I.price > I.ma200 ? 25 : 0) : null, `vs ${fmt(I.ma200)}`),
      item("Price above 200-week MA", 20, has("price", "ma200w") ? (I.price > I.ma200w ? 20 : 0) : null, `vs ${fmt(I.ma200w)}`),
      item("50-day MA higher than 7 days ago", 10, has("ma50", "ma50Prev") ? (I.ma50 > I.ma50Prev ? 10 : 0) : null, `${fmt(I.ma50Prev)} → ${fmt(I.ma50)}`),
      item("Weekly close streak (±3 weeks = full / none)", 15, has("weekStreak") ? clamp(7.5 + I.weekStreak * 2.5, 0, 15) : null,
        has("weekStreak") ? (I.weekStreak > 0 ? `${I.weekStreak} higher` : I.weekStreak < 0 ? `${-I.weekStreak} lower` : "flat") + " weekly closes" : "—"),
    ];

    // 2. Flows: ETF 5-day clamp(30 + F/1500×30, 0, 60) ($M) · stablecoins 30-day clamp(20 + C/3×20, 0, 40) (%)
    P.flows = [
      item("Spot ETF net flow, 5 days (−$1.5B → 0, +$1.5B → 60)", 60, has("etf5d") ? clamp(30 + I.etf5d / 1e6 / 1500 * 30, 0, 60) : null, usdM(I.etf5d)),
      item("Stablecoin supply, 30 days (−3% → 0, +3% → 40)", 40, has("stable30d") ? clamp(20 + I.stable30d / 3 * 20, 0, 40) : null, pct(I.stable30d)),
    ];

    // 3. Derivatives & sentiment (contrarian): F&G 50×(1−FG/100) · funding z clamp(17.5 − z/1.5×17.5, 0, 35) · OI clamp(7.5 − ΔOI/10×7.5, 0, 15)
    P.deriv = [
      item("Fear & Greed, contrarian (0 → 50, 100 → 0)", 50, has("fng") ? clamp(50 * (1 - I.fng / 100), 0, 50) : null, has("fng") ? String(I.fng) : "—"),
      item("Funding vs last 90 days (z −1.5 → 35, +1.5 → 0)", 35, has("fundingZ") ? clamp(17.5 - I.fundingZ / 1.5 * 17.5, 0, 35) : null, has("fundingZ") ? "z " + (+I.fundingZ).toFixed(2) : "—"),
      item("Open interest, 7 days (−10% → 15, +10% → 0)", 15, has("oiChg7d") ? clamp(7.5 - I.oiChg7d / 10 * 7.5, 0, 15) : null, pct(I.oiChg7d)),
    ];

    // 4. Macro: DXY < 50d 25 · 10Y 14-day change clamp(12.5 − bps/25×12.5, 0, 25) · QQQ > 50d 25 · VIX clamp(25×(25−VIX)/10, 0, 25)
    P.macro = [
      item("Dollar index below its 50-day MA", 25, has("dxy", "dxyMa50") ? (I.dxy < I.dxyMa50 ? 25 : 0) : null, `${fmt(I.dxy, 2)} vs ${fmt(I.dxyMa50, 2)}`),
      item("US 10-year yield, 14-day change (−25 bp → 25, +25 bp → 0)", 25, has("us10yChg14") ? clamp(12.5 - I.us10yChg14 / 25 * 12.5, 0, 25) : null,
        has("us10yChg14") ? (I.us10yChg14 > 0 ? "+" : "") + (+I.us10yChg14).toFixed(0) + " bp" : "—"),
      item("QQQ above its 50-day MA", 25, has("qqq", "qqqMa50") ? (I.qqq > I.qqqMa50 ? 25 : 0) : null, `${fmt(I.qqq, 2)} vs ${fmt(I.qqqMa50, 2)}`),
      item("VIX (15 → 25, 25 → 0)", 25, has("vix") ? clamp(25 * (25 - I.vix) / 10, 0, 25) : null, fmt(I.vix, 1)),
    ];

    // 5. Momentum: daily RSI clamp(40×(RSI−30)/40) · weekly RSI clamp(40×(RSI−35)/30) · turn bonus 20 / 10 / 0
    const dR = has("rsiD", "rsiD3") ? I.rsiD - I.rsiD3 : null;
    P.momentum = [
      item("Daily RSI(14) (30 → 0, 70 → 40)", 40, has("rsiD") ? clamp(40 * (I.rsiD - 30) / 40, 0, 40) : null, fmt(I.rsiD, 1)),
      item("Weekly RSI(14) (35 → 0, 65 → 40)", 40, has("rsiW") ? clamp(40 * (I.rsiW - 35) / 30, 0, 40) : null, fmt(I.rsiW, 1)),
      item("Turn up (RSI < 45 and +3 in 3 days = 20, rising = 10)", 20, dR === null ? null : I.rsiD < 45 && dR > 3 ? 20 : dR > 0 ? 10 : 0,
        dR === null ? "—" : `${dR > 0 ? "+" : ""}${dR.toFixed(1)} in 3 days`),
    ];

    // 6. Cycle: days since ATH 50/35/25/10/0 · MVRV clamp(50×(3−MVRV)/2, 0, 50)
    const d = I.daysSinceAth;
    P.cycle = [
      item("Days since all-time high (350–450 = bottom window)", 50, ok(d) ? (d >= 350 && d <= 450 ? 50 : d > 450 && d <= 700 ? 35 : d >= 200 && d < 350 ? 25 : d > 700 ? 10 : 0) : null, ok(d) ? `day ${d}` : "—"),
      item("MVRV (1.0 → 50, 3.0 → 0)", 50, has("mvrv") ? clamp(50 * (3 - I.mvrv) / 2, 0, 50) : null, fmt(I.mvrv, 2)),
    ];

    // 7. Event risk: 100 − 40 per scheduled event in the next 48 h − 75 for an incident in the last 48 h
    const H48 = 48 * 3600e3;
    const evs = Array.isArray(I.events) ? I.events : null;
    let ev = null, label = "—";
    if (evs) {
      const t = (e) => Date.parse(e.date + (e.date.length <= 10 ? "T12:00:00Z" : ""));
      const ahead = evs.filter((e) => (e.type === "fomc" || e.type === "cpi" || e.type === "market") && t(e) >= now - 12 * 3600e3 && t(e) - now <= H48);
      const hack = evs.filter((e) => e.type === "incident" && t(e) <= now && now - t(e) <= H48);
      const shock = evs.filter((e) => e.type === "shock" && t(e) - 12 * 3600e3 <= now && now - t(e) <= 7 * 86400e3);
      ev = clamp(100 - 40 * ahead.length - (hack.length || shock.length ? 75 : 0), 0, 100);
      label = ahead.concat(hack, shock).map((e) => e.name).join(" · ") || "nothing scheduled";
    }
    P.events = [item("Event risk: −40 per event in next 48 h, −75 for 48 h after a hack or 7 days after a shock", 100, ev, label)];
    for (const k in P) for (const x of P[k]) x.pts = r1(x.pts);

    const mk = (k, w, group) => {
      const items = P[k], sc = items.reduce((a, x) => a + x.pts, 0);
      return { key: k, name: NAMES[k], group, weight: w, score: sc, weighted: sc * w / 100, items, unknown: items.filter((x) => !x.known).length };
    };
    const parts = Object.keys(WEIGHTS).map((k) => mk(k, WEIGHTS[k], "direction"));
    const bparts = Object.keys(BOTTOM_WEIGHTS).map((k) => mk(k, BOTTOM_WEIGHTS[k], "bottom"));
    const raw = parts.reduce((a, p) => a + p.weighted, 0);
    const bottom = bparts.reduce((a, p) => a + p.weighted, 0);

    // crash brake: closed-candle trigger (today or the last 3 days) or live price 8%+ under the last close
    let brake = null;
    if (I.brakeDay) brake = { since: I.brakeDay, why: I.brakeWhy, live: false };
    if (ok(I.liveChg) && I.liveChg <= BRAKE.day) brake = { since: "now", why: `live ${(+I.liveChg).toFixed(1)}% vs last close`, live: true };
    const total = brake ? Math.min(raw, BRAKE.cap) : raw;
    const grade = Math.round(total);
    const b = BANDS.find((x) => grade >= x.min);
    return { date: I.date, score: grade, exact: total, raw, letter: b.letter, label: b.label, use: b.use, brake,
      bottom: Math.round(bottom), bottomExact: bottom, parts, bparts, all: parts.concat(bparts),
      unknown: parts.concat(bparts).reduce((a, p) => a + p.unknown, 0) };
  }
  // early sign of a turn: market washed out (bottom 80+) and the direction grade up 15+ in 7 days
  const reversalWatch = (bottom, chg7) => bottom >= 80 && chg7 != null && chg7 >= 15;

  // ---------- data collection (browser and Node: pass a get(url) -> JSON) ----------
  const URLS = {
    daily: "https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000",
    weekly: "https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1w&limit=1000",
    funding: "https://fapi.binance.com/fapi/v1/fundingRate?symbol=BTCUSDT&limit=1000",
    oi: "https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=1d&limit=10",
    fng: "https://api.alternative.me/fng/?limit=10",
    stable: "https://stablecoins.llama.fi/stablecoincharts/all",
  };
  const closed = (rows) => {
    const k = rows.map((x) => ({ t: Math.floor(x[0] / 1000), h: +x[2], c: +x[4], ct: x[6] }));
    return k.filter((x) => x.ct < Date.now());
  };
  async function collect(get, opts = {}) {
    const I = {}, errors = {};
    const step = async (name, fn) => { try { await fn(); } catch (e) { errors[name] = String(e && e.message || e); } };
    let daily = null, weekly = null;
    await Promise.all([
      step("daily", async () => {
        const raw = await get(URLS.daily); daily = closed(raw);
        const last = raw[raw.length - 1];
        if (last && last[6] >= Date.now()) I.livePrice = +last[4];   // the candle still forming = live price
      }),
      step("weekly", async () => { weekly = closed(await get(URLS.weekly)); }),
      step("funding", async () => { const f = fundingZ(await get(URLS.funding)); if (f) { I.fundingZ = f.z; I.fundingDaily = f.daily; } }),
      step("oi", async () => {
        const r = await get(URLS.oi);
        if (r.length >= 8) I.oiChg7d = (+r[r.length - 1].sumOpenInterest / +r[r.length - 8].sumOpenInterest - 1) * 100;
      }),
      step("fng", async () => {
        const d = (await get(URLS.fng)).data;   // newest first
        I.fng = +d[0].value; if (d[7]) I.fng7 = +d[7].value;
      }),
      step("stable", async () => {
        const a = await get(URLS.stable), n = a.length;
        const v = (x) => +(x.totalCirculatingUSD && x.totalCirculatingUSD.peggedUSD || x.totalCirculating && x.totalCirculating.peggedUSD);
        I.stableTotal = v(a[n - 1]);
        if (n > 31) I.stable30d = (v(a[n - 1]) / v(a[n - 31]) - 1) * 100;
      }),
    ]);
    Object.assign(I, fromCandles(daily, weekly));
    if (ok(I.livePrice) && ok(I.price)) I.liveChg = (I.livePrice / I.price - 1) * 100;
    return { inputs: I, errors };
  }

  // server file (docs/grade-inputs.json) fills what a browser cannot fetch: macro, ETF flows, MVRV, events
  const SERVER_KEYS = ["etf5d", "etf5dAsOf", "dxy", "dxyMa50", "us10y", "us10yChg14", "qqq", "qqqMa50", "vix", "mvrv", "events"];
  function merge(live, server) {
    const I = Object.assign({}, live);
    if (server) for (const k of SERVER_KEYS) if (server[k] !== undefined && server[k] !== null && I[k] === undefined) I[k] = server[k];
    return I;
  }

  const api = { WEIGHTS, BOTTOM_WEIGHTS, BRAKE, reversalWatch, NAMES, BANDS, URLS, sma, rsiSeries, fromCandles, fundingZ, score, collect, merge, SERVER_KEYS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.GradeCore = api;
})(typeof window !== "undefined" ? window : globalThis);
