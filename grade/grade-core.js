// Daily Market Grade for Bitcoin (0–100), from the "Bitcoin Market Study & Daily Market Grade" doc.
// Seven parts, each scored 0–100 by fixed point rules, then weighted:
//   Trend 25% · Flows 20% · Derivatives & sentiment 15% · Macro 15% · Momentum 10% · Cycle 10% · Event risk 5%
// An input we have no data for earns half of its points and is flagged, so a missing feed never swings the grade.
// Used by the dashboard (Grade tab) and by grade/collect.mjs (daily GitHub job that stores the history).
(function (root) {
  "use strict";

  const WEIGHTS = { trend: 25, flows: 20, deriv: 15, macro: 15, momentum: 10, cycle: 10, events: 5 };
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
      I.ma50Prev = sma(c, 50, n - 10);
      I.priceChg7d = n > 7 ? (c[n - 1] / c[n - 8] - 1) * 100 : null;
      const r = rsiSeries(c);
      I.rsiD = r[n - 1]; I.rsiD5 = r[n - 6];
    }
    if (weekly && weekly.length > 20) {
      const c = weekly.map((k) => k.c), n = c.length;
      I.ma200w = sma(c, 200);
      const r = rsiSeries(c);
      I.rsiW = r[n - 1]; I.rsiWPrev = r[n - 2];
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

  function score(I, opts = {}) {
    const now = opts.now ? new Date(opts.now) : new Date();
    const P = {};

    // Trend (100): >50d 30 · >200d 30 · >200w 20 · 50d rising (vs 10 days ago) 20
    P.trend = [
      item("Price above 50-day MA", 30, ok(I.price) && ok(I.ma50) ? (I.price > I.ma50 ? 30 : 0) : null, `${fmt(I.price)} vs ${fmt(I.ma50)}`),
      item("Price above 200-day MA", 30, ok(I.price) && ok(I.ma200) ? (I.price > I.ma200 ? 30 : 0) : null, `vs ${fmt(I.ma200)}`),
      item("Price above 200-week MA", 20, ok(I.price) && ok(I.ma200w) ? (I.price > I.ma200w ? 20 : 0) : null, `vs ${fmt(I.ma200w)}`),
      item("50-day MA rising (vs 10 days ago)", 20, ok(I.ma50) && ok(I.ma50Prev) ? (I.ma50 > I.ma50Prev ? 20 : 0) : null, `${fmt(I.ma50Prev)} → ${fmt(I.ma50)}`),
    ];

    // Flows (100): ETF 5-day 50/35/15/0 · stablecoins 30-day 30/20/10/0 · coins leaving exchanges 20
    P.flows = [
      item("Spot ETF net flow, 5 days", 50, ok(I.etf5d) ? band(I.etf5d, [[(x) => x > 500e6, 50], [(x) => x > 0, 35], [(x) => x > -500e6, 15]]) : null, usdM(I.etf5d)),
      item("Stablecoin supply, 30-day change", 30, ok(I.stable30d) ? band(I.stable30d, [[(x) => x > 2, 30], [(x) => x > 0, 20], [(x) => x > -2, 10]]) : null, pct(I.stable30d)),
      item("Coins leaving exchanges (7-day netflow < 0)", 20, ok(I.exchNetflow7d) ? (I.exchNetflow7d < 0 ? 20 : 0) : null, ok(I.exchNetflow7d) ? fmt(I.exchNetflow7d) + " BTC" : "—"),
    ];

    // Derivatives & sentiment (100): funding z 40/25/10/0 · Fear & Greed 30/20/15/10/0 · open interest 30/15/0
    const fg = I.fng, fg7 = I.fng7;
    const oi = I.oiChg7d, pc = I.priceChg7d;
    P.deriv = [
      item("Funding vs last 90 days (z-score)", 40, ok(I.fundingZ) ? band(I.fundingZ, [[(z) => z <= -1.28, 40], [(z) => z <= 0, 25], [(z) => z <= 1.28, 10]]) : null, ok(I.fundingZ) ? "z " + (+I.fundingZ).toFixed(2) : "—"),
      item("Fear & Greed", 30, ok(fg) ? (fg <= 20 ? (ok(fg7) && fg > fg7 ? 30 : 20) : fg <= 50 ? 15 : fg <= 75 ? 10 : 0) : null, ok(fg) ? `${fg}${ok(fg7) ? " (7 days ago " + fg7 + ")" : ""}` : "—"),
      item("Open interest, 7 days", 30, ok(oi) && ok(pc) ? (oi < 0 && pc < 0 ? 30 : oi > 0 && pc < 0 ? 0 : 15) : null, `OI ${pct(oi)} · price ${pct(pc)}`),
    ];

    // Macro (100): next FOMC 20/10/0 · DXY < 50d 20 · 10Y falling (20 days) 20 · QQQ > 50d 20 · VIX 20/10/0
    const fomc = { cut: 20, hold: 10, hike: 0 }[I.fomcPriced];
    P.macro = [
      item("Next FOMC priced (cut / hold / hike)", 20, fomc === undefined ? null : fomc, I.fomcPriced || "—"),
      item("Dollar index below its 50-day MA", 20, ok(I.dxy) && ok(I.dxyMa50) ? (I.dxy < I.dxyMa50 ? 20 : 0) : null, `${fmt(I.dxy, 2)} vs ${fmt(I.dxyMa50, 2)}`),
      item("US 10-year yield lower than 20 days ago", 20, ok(I.us10y) && ok(I.us10yPrev) ? (I.us10y < I.us10yPrev ? 20 : 0) : null, `${fmt(I.us10yPrev, 2)}% → ${fmt(I.us10y, 2)}%`),
      item("QQQ above its 50-day MA", 20, ok(I.qqq) && ok(I.qqqMa50) ? (I.qqq > I.qqqMa50 ? 20 : 0) : null, `${fmt(I.qqq, 2)} vs ${fmt(I.qqqMa50, 2)}`),
      item("VIX below 20 (20–25 half)", 20, ok(I.vix) ? (I.vix < 20 ? 20 : I.vix <= 25 ? 10 : 0) : null, fmt(I.vix, 1)),
    ];

    // Momentum (100): daily RSI > 50 30 · weekly RSI > 50 30 · daily RSI up (5 days) 20 · weekly RSI up 20
    P.momentum = [
      item("Daily RSI(14) above 50", 30, ok(I.rsiD) ? (I.rsiD > 50 ? 30 : 0) : null, fmt(I.rsiD, 1)),
      item("Weekly RSI(14) above 50", 30, ok(I.rsiW) ? (I.rsiW > 50 ? 30 : 0) : null, fmt(I.rsiW, 1)),
      item("Daily RSI higher than 5 days ago", 20, ok(I.rsiD) && ok(I.rsiD5) ? (I.rsiD > I.rsiD5 ? 20 : 0) : null, `${fmt(I.rsiD5, 1)} → ${fmt(I.rsiD, 1)}`),
      item("Weekly RSI higher than last week", 20, ok(I.rsiW) && ok(I.rsiWPrev) ? (I.rsiW > I.rsiWPrev ? 20 : 0) : null, `${fmt(I.rsiWPrev, 1)} → ${fmt(I.rsiW, 1)}`),
    ];

    // Cycle (100): days since ATH 40/20/0 · MVRV 40/30/15/5/0 · within 20% of realized price 20
    const d = I.daysSinceAth, mv = I.mvrv;
    const rp = ok(I.realizedPrice) ? I.realizedPrice : ok(mv) && ok(I.price) && mv > 0 ? I.price / mv : null;
    P.cycle = [
      item("Days since all-time high (bottom window 300–450)", 40, ok(d) ? (d >= 300 && d <= 450 ? 40 : (d >= 200 && d < 300) || (d > 450 && d <= 550) ? 20 : 0) : null, ok(d) ? `day ${d}` : "—"),
      item("MVRV", 40, ok(mv) ? band(mv, [[(x) => x < 1, 40], [(x) => x < 1.5, 30], [(x) => x < 2.5, 15], [(x) => x < 3.5, 5]]) : null, fmt(mv, 2)),
      item("Price within 20% of realized price", 20, ok(rp) && ok(I.price) ? (Math.abs(I.price / rp - 1) <= 0.2 ? 20 : 0) : null, ok(rp) ? "realized " + fmt(rp) : "—"),
    ];

    // Event risk (100): start 100 · FOMC/CPI in next 48h −60 · other market event in next 48h −40 · incident in last 48h −40
    const H48 = 48 * 3600e3;
    let ev = 100; const hits = [];
    const evs = Array.isArray(I.events) ? I.events : null;
    if (evs) {
      const near = (e, back) => {
        const t = Date.parse(e.date + (e.date.length <= 10 ? "T12:00:00Z" : ""));
        return back ? t <= now && now - t <= H48 : t >= now - 12 * 3600e3 && t - now <= H48;
      };
      if (evs.some((e) => (e.type === "fomc" || e.type === "cpi") && near(e))) { ev -= 60; hits.push(...evs.filter((e) => (e.type === "fomc" || e.type === "cpi") && near(e)).map((e) => e.name)); }
      if (evs.some((e) => e.type === "market" && near(e))) { ev -= 40; hits.push(...evs.filter((e) => e.type === "market" && near(e)).map((e) => e.name)); }
      if (evs.some((e) => e.type === "incident" && near(e, true))) { ev -= 40; hits.push(...evs.filter((e) => e.type === "incident" && near(e, true)).map((e) => e.name)); }
    }
    P.events = [item("Event risk, next 48 hours", 100, evs ? Math.max(0, ev) : null, evs ? (hits.length ? hits.join(" · ") : "nothing scheduled") : "—")];

    const parts = Object.keys(WEIGHTS).map((k) => {
      const items = P[k];
      const s = items.reduce((a, x) => a + x.pts, 0);
      return { key: k, name: NAMES[k], weight: WEIGHTS[k], score: s, weighted: s * WEIGHTS[k] / 100, items, unknown: items.filter((x) => !x.known).length };
    });
    const total = parts.reduce((a, p) => a + p.weighted, 0);
    const grade = Math.round(total);
    const b = BANDS.find((x) => grade >= x.min);
    return { date: I.date, score: grade, exact: total, letter: b.letter, label: b.label, use: b.use, parts, unknown: parts.reduce((a, p) => a + p.unknown, 0) };
  }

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
      step("daily", async () => { daily = closed(await get(URLS.daily)); }),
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
    return { inputs: I, errors };
  }

  // server file (docs/grade-inputs.json) fills what a browser cannot fetch: macro, ETF flows, MVRV, events
  const SERVER_KEYS = ["etf5d", "etf5dAsOf", "exchNetflow7d", "fomcPriced", "dxy", "dxyMa50", "us10y", "us10yPrev", "qqq", "qqqMa50", "vix", "mvrv", "realizedPrice", "events"];
  function merge(live, server) {
    const I = Object.assign({}, live);
    if (server) for (const k of SERVER_KEYS) if (server[k] !== undefined && server[k] !== null && I[k] === undefined) I[k] = server[k];
    return I;
  }

  const api = { WEIGHTS, NAMES, BANDS, URLS, sma, rsiSeries, fromCandles, fundingZ, score, collect, merge, SERVER_KEYS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.GradeCore = api;
})(typeof window !== "undefined" ? window : globalThis);
