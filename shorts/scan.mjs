// Addis 4H — daily 4H scan for the "4H Scan" Short (runs on GitHub's servers: Binance + Yahoo data).
// Same engine and rule as the Live page and the Telegram alerts (alerts/dfilters.js, alerts/config.json):
// BUY = a closed 4H candle closes above the 20-candle high while Trend lines + Volume + Oscillators agree and the daily close is
// above its 50-day average; SELL = the mirror below the 50-day (crypto only); gold buys only, above its 200-day; stocks buys only.
// For every symbol it scores the last day of closed 4H candles (n/4 = Breakout, Trend lines, Volume, Oscillators on the side the
// 50-day average allows), ranks them, and lists the signals, exits and open trades of the past 24 hours.
// Output: scan/scan.json (+ a readable summary in the log).
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const F = require("../alerts/dfilters.js");
const D = require("../alerts/donchian-core.js");
const cfg = JSON.parse(readFileSync(join(here, "..", "alerts", "config.json"), "utf8"));
const bits = (names) => names.reduce((m, n) => m | (1 << F.KEYS.indexOf(n)), 0);
const NEED = bits(cfg.filters || ["rays", "volume", "osc"]), PLUS = bits(cfg.aplus || ["structure"]);
const LIVE_SINCE = Math.floor(Date.parse((cfg.liveSince || "2026-11-28") + "T00:00:00Z") / 1000);
const now = Math.floor(Date.now() / 1000), DAY = 86400, TF = 4 * 3600;
// master switch (docs/strategy.json): which signal is live since when — the Short follows the live one
const PERIODS = JSON.parse(readFileSync(join(here, "..", "docs", "strategy.json"), "utf8")).periods.map((p) => ({ rule: p.rule, since: Math.floor(Date.parse(p.since) / 1000) })).sort((a, b) => a.since - b.since);
const RULE_NOW = PERIODS[PERIODS.length - 1];
const ruleAt = (t) => { let on = null; for (const p of PERIODS) if (p.since <= t) on = p.rule; return on; };

// universe: kind "coin" (Binance spot, 24/7), "gold" (PAXGUSDT, 200-day, buys only), "stock" (Yahoo, US session 4H, buys only)
// live: the symbol is in the live alert system (alerts/config.json); the others are scanned with the same rule but are not traded
const COINS = (process.env.SCAN_COINS || "BTC,ETH,SOL,BNB,XRP,DOGE,ADA,AVAX,LINK,ZEC").split(",");
// SCAN_STOCKS=none and SCAN_GOLD=0: crypto only (weekends — gold and US stocks are closed)
const STOCKS = (process.env.SCAN_STOCKS || "QQQ,SPY,NVDA,TSLA,AAPL,MSFT,META,MSTR").split(",").filter((x) => x && x !== "none");
const GOLD = process.env.SCAN_GOLD !== "0";
const liveCfg = Object.fromEntries(cfg.symbols.filter((s) => s.enabled).map((s) => [s.name, s]));
const U = [
  ...COINS.map((c) => { const name = c + "USDT", L = liveCfg[name]; return { name, label: c, kind: "coin", src: name, sides: L ? L.sides || "long" : "both", live: !!L }; }),
  ...(GOLD ? [{ name: "PAXGUSDT", label: "GOLD", kind: "gold", src: "PAXGUSDT", sides: "long", live: !!liveCfg["Gold (XAU)"] }] : []),
  ...STOCKS.map((s) => ({ name: s, label: s, kind: "stock", src: s, sides: "long", live: false })),
];

const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", Accept: "*/*" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJSON(url, headers = {}) {
  for (let a = 0; a < 4; a++) {
    try {
      const r = await fetch(url, { headers: { ...UA, ...headers } });
      if (r.status === 429) { await sleep(4000 * (a + 1)); continue; }
      if (!r.ok) throw new Error(`HTTP ${r.status} from ${new URL(url).host}`);
      return await r.json();
    } catch (e) { if (a === 3) throw e; await sleep(2000); }
  }
}
// closed 1H candles (about 83 days), for the Second entry signal (same as alerts/run.mjs)
async function hourly(sym) {
  let err;
  for (const base of ["https://data-api.binance.vision/api/v3/klines", "https://api.binance.com/api/v3/klines"]) try {
    let all = [], end = "";
    for (let g = 0; g < 2; g++) { const j = await getJSON(`${base}?symbol=${sym}&interval=1h&limit=1000${end}`); if (!Array.isArray(j) || !j.length) throw new Error("no 1H candles"); all = j.concat(all); end = `&endTime=${j[0][0] - 1}`; if (j.length < 1000) break; }
    return kl(all).filter((x) => x.t + 3600 <= now);
  } catch (e) { err = e; }
  throw err;
}
const kl = (j) => j.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
async function binance(sym) {
  let err;
  for (const host of ["https://data-api.binance.vision", "https://api.binance.com"]) {
    try {
      const all = kl(await getJSON(`${host}/api/v3/klines?symbol=${sym}&interval=4h&limit=1000`));
      const daily = kl(await getJSON(`${host}/api/v3/klines?symbol=${sym}&interval=1d&limit=500`)).filter((x) => x.t + DAY <= now);
      const last = all[all.length - 1];
      return { c: all.filter((x) => x.t + TF <= now), price: last.c, daily, fee: { feePct: cfg.feePct ?? 0.05, fundingPct: cfg.fundingPct ?? 0.01 } };
    } catch (e) { err = e; }
  }
  throw err;
}
let YH = null;
async function yAuth() {
  if (YH) return YH;
  try {
    const c = await fetch("https://fc.yahoo.com", { headers: UA, redirect: "manual" });
    const cookie = (c.headers.get("set-cookie") || "").split(";")[0];
    const cr = await fetch("https://query2.finance.yahoo.com/v1/test/getcrumb", { headers: { ...UA, Cookie: cookie } });
    YH = { cookie, crumb: cr.ok ? await cr.text() : "" };
  } catch { YH = { cookie: "", crumb: "" }; }
  return YH;
}
async function yahoo(sym, interval, range) {
  const A = await yAuth();
  const q = `interval=${interval}&range=${range}&includePrePost=false${A.crumb ? "&crumb=" + encodeURIComponent(A.crumb) : ""}`;
  let j;
  try { j = await getJSON(`https://query2.finance.yahoo.com/v8/finance/chart/${sym}?${q}`, A.cookie ? { Cookie: A.cookie } : {}); }
  catch { j = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?${q}`, A.cookie ? { Cookie: A.cookie } : {}); }
  const res = j.chart.result[0], qq = res.indicators.quote[0];
  await sleep(800);
  return { meta: res.meta, bars: res.timestamp.map((t, i) => ({ t, o: qq.open[i], h: qq.high[i], l: qq.low[i], c: qq.close[i], v: qq.volume[i] || 0 })).filter((x) => [x.o, x.h, x.l, x.c].every((v) => v != null)) };
}
// US session 4H candles like TradingView: 9:30–13:30 and 13:30–16:00 ET (the first 4 hourly bars, then the rest)
const dayUTC = (t) => Math.floor(t / DAY) * DAY;
async function stock(sym) {
  const h1 = (await yahoo(sym, "60m", "400d")).bars;
  const days = new Map();
  for (const x of h1) { const d = dayUTC(x.t - 4 * 3600); if (!days.has(d)) days.set(d, []); days.get(d).push(x); }
  const c = [];
  for (const bars of days.values()) for (const [g, full] of [[bars.slice(0, 4), 4], [bars.slice(4), 3]]) {
    if (!g.length) continue;
    const closed = g.length >= full && g[g.length - 1].t + 3600 <= now + 60;
    if (closed) c.push({ t: g[0].t, o: g[0].o, h: Math.max(...g.map((x) => x.h)), l: Math.min(...g.map((x) => x.l)), c: g[g.length - 1].c, v: g.reduce((a, x) => a + x.v, 0) });
  }
  const dy = await yahoo(sym, "1d", "2y");
  // a daily bar is known after that day's close (next 00:00 UTC)
  const daily = dy.bars.map((x) => ({ ...x, t: dayUTC(x.t) })).filter((x) => x.t + DAY <= now);
  return { c, price: dy.meta.regularMarketPrice || h1[h1.length - 1].c, prevClose: dy.bars.length > 1 ? dy.bars[dy.bars.length - 2].c : dy.meta.chartPreviousClose, daily, fee: { feePct: 0.02, fundingPct: 0 } };
}

function smaAt(daily, n, t) {   // N-day average and close of the last daily candle closed by time t
  let a = -1; for (let i = daily.length - 1; i >= 0; i--) if (daily[i].t + DAY <= t) { a = i; break; }
  if (a < n - 1) return null;
  let s = 0; for (let i = a - n + 1; i <= a; i++) s += daily[i].c;
  return { above: daily[a].c > s / n, close: daily[a].c, sma: s / n, len: n };
}
const CHECKS = ["breakout", "rays", "volume", "osc"];
const NAMES = { breakout: "Breakout", rays: "Trend lines", volume: "Volume", osc: "Oscillators", structure: "Structure (A+)" };

const out = { liveRule: RULE_NOW.rule, liveRuleSince: new Date(RULE_NOW.since * 1000).toISOString(), periods: PERIODS, generated: new Date().toISOString(), rule: "Donchian 20 breakout + Trend lines + Volume + Oscillators on a closed 4H; 50-day side (gold 200-day, buys only; stocks buys only); A+ = 1D Structure", liveSince: cfg.liveSince, symbols: [], problems: [] };
for (const u of U) {
  try {
    const d = u.kind === "stock" ? await stock(u.src) : await binance(u.src);
    if (d.c.length < 260 || d.daily.length < 60) throw new Error(`not enough candles (${d.c.length} 4H, ${d.daily.length} 1D)`);
    const X = F.context({ "4h": d.c, "1d": d.daily }, "4h");
    const trendLen = u.kind === "gold" ? 200 : 50;
    const allow = (k, dir) => { const st = smaAt(d.daily, trendLen, d.c[k].t + TF); return !!st && (dir > 0 ? st.above : !st.above); };
    const res = F.replayDonchian(X, { need: NEED, plus: PLUS, sides: u.sides, allow });
    const tr = smaAt(d.daily, trendLen, now);
    // side the rule watches now: +1 buys, -1 sells, 0 none (below the average on a buys-only market)
    const side = !tr ? 0 : tr.above ? 1 : u.sides === "both" ? -1 : 0;
    const K = d.c.length - 1, dir = side || 1;
    // the past day of closed 4H candles (stocks: the last session's two candles)
    const inDay = (k) => k === K || (u.kind === "stock" ? k >= K - 1 : k >= K - 5 && d.c[k].t + TF > now - DAY);
    const day = [];
    for (let k = K; k >= 0 && inDay(k); k--) {
      const ck = F.checks(X, k, dir);
      day.unshift({ t: d.c[k].t, close: d.c[k].c, n: CHECKS.filter((c) => ck[c]).length, ok: Object.fromEntries([...CHECKS, "structure"].map((c) => [c, !!ck[c]])) });
    }
    const last = day[day.length - 1];
    const ck = F.checks(X, K, dir);
    // level the NEXT candle must close beyond: the 20-candle high/low including the last closed candle
    let hi = -Infinity, lo = Infinity; for (let j = K - 19; j <= K; j++) { hi = Math.max(hi, d.c[j].h); lo = Math.min(lo, d.c[j].l); }
    const level = dir > 0 ? hi : lo;
    const ref24 = u.kind === "stock" ? d.prevClose : (d.c.find((x) => x.t + TF > now - DAY) || d.c[K]).o;
    const exitR = (e) => { const t = res.trades.find((x) => x.exitT === e.t && x.dir === e.dir); return t ? D.netR(t, d.fee) : e.r; };
    const evMap = (e) => ({ type: e.type, t: e.t, dir: e.dir, price: e.price, stop: e.stop, r: e.type === "exit" ? exitR(e) : undefined, aplus: !!e.aplus });
    const week = res.events.filter((e) => e.t + TF > now - 7 * DAY && ["signal", "exit"].includes(e.type)).map(evMap);
    const d7 = d.daily.filter((x) => x.t + DAY <= now - 6 * DAY).slice(-1)[0];   // last daily close a week ago
    const evs = res.events.filter((e) => e.t + TF > now - DAY && ["signal", "filled", "skipped", "exit"].includes(e.type))
      .map((e) => ({ type: e.type, t: e.t, dir: e.dir, price: e.price, stop: e.stop, r: e.type === "exit" ? exitR(e) : undefined, aplus: !!e.aplus, checks: e.checks ? CHECKS.filter((c) => e.checks[c]).map((c) => NAMES[c]) : undefined }));
    const p = res.position;
    const position = p ? { dir: p.dir, entry: p.entry, entryT: p.entryT, stop: p.stop, aplus: !!p.aplus, r: D.netR({ dir: p.dir, entry: p.entry, stop0: p.stop0, t: p.entryT, exit: d.price, exitT: now }, d.fee), stopDistPct: (p.stop - d.price) / d.price * 100 } : null;
    const paper = D.paper(res.trades, res.position, { ...res.last, c: d.price, t: now }, LIVE_SINCE, d.fee);
    const s = {
      name: u.name, label: u.label, kind: u.kind, live: u.live, sides: u.sides, price: d.price, chg24: (d.price - ref24) / ref24 * 100,
      trend: tr ? { len: trendLen, above: tr.above, sma: tr.sma } : null, side,
      watching: side > 0 ? "BUYS" : side < 0 ? "SELLS" : `none (below ${trendLen}-day)`,
      n: side ? last.n : 0, nRaw: last.n, checks: last.ok, aplus: side ? !!ck.structure : false, osc: F.oscLabel ? F.oscLabel(ck.oscRating) : undefined,
      dayN: day.map((x) => x.n), dayMax: side ? Math.max(...day.map((x) => x.n)) : 0,
      level, levelDistPct: (level - d.price) / d.price * 100,
      signalNow: !!res.pending,
      events: evs, position,
      paper: u.live ? { n: paper.n, wins: paper.wins, total: paper.total, open: paper.open ? paper.open.r : null } : null,
      chg7: d7 ? (d.price - d7.c) / d7.c * 100 : null, weekEvents: week,
      daily: d.daily.slice(-260).map((x) => [x.t, +x.o.toPrecision(8), +x.h.toPrecision(8), +x.l.toPrecision(8), +x.c.toPrecision(8)]),
      candles: d.c.slice(-48).map((x) => [x.t, +x.o.toPrecision(8), +x.h.toPrecision(8), +x.l.toPrecision(8), +x.c.toPrecision(8)]),
    };
    // the live signals of the master switch: Second entry (and Reverse trades entered while it was on, followed to their end)
    if (u.kind !== "stock") {
      try {
        const h = await hourly(u.src), S2 = F.replaySecond(X, h, { sides: "both" }), RV = F.replayReverse(X, { stopPct: 3, sides: "both" });
        const nr = (t) => D.netR(t, d.fee), openR = (p) => D.netR({ dir: p.dir, entry: p.entry, stop0: p.stop0, t: p.entryT, exit: d.price, exitT: now }, d.fee);
        const pos = (p, rule) => p && ruleAt(p.entryT) === rule ? { dir: p.dir, entry: p.entry, entryT: p.entryT, stop: p.stop, target: p.target, r: openR(p), stopDistPct: (p.stop - d.price) / d.price * 100 } : null;
        const ev = (res, rule) => res.events.filter((e) => e.t + TF > now - DAY && ["signal", "exit", "skipped"].includes(e.type) && ruleAt(e.entryT || e.t + TF) === rule)
          .map((e) => ({ type: e.type, t: e.t, dir: e.dir, price: e.price, stop: e.stop, level: e.level, r: e.type === "exit" ? (() => { const t = res.trades.find((x) => x.exitT === e.exitT && x.dir === e.dir); return t ? nr(t) : e.r; })() : undefined }));
        const closed = (res, rule) => res.trades.filter((t) => ruleAt(t.t) === rule).map((t) => ({ dir: t.dir, t: t.t, exitT: t.exitT, entry: t.entry, exit: t.exit, r: nr(t) }));
        s.second = { setup: S2.setup, pending: S2.pending, position: pos(S2.position, "second"), events: ev(S2, "second"), trades: closed(S2, "second"), price: d.price };
        s.reverse = { position: pos(RV.position, "reverse"), events: ev(RV, "reverse"), trades: closed(RV, "reverse") };
        const st = S2.setup, f = (x) => +(+x).toPrecision(6);
        console.log(`   SECOND ${u.label}: ${s.second.position ? `IN A ${s.second.position.dir > 0 ? "BUY" : "SELL"} entry ${f(s.second.position.entry)} stop ${f(s.second.position.stop)} ${s.second.position.r.toFixed(2)}R` : S2.pending ? `SIGNAL ${S2.pending.dir > 0 ? "BUY" : "SELL"} stop ${f(S2.pending.stop)}` : st ? `setup step ${st.step} ${st.dir > 0 ? "up" : "down"}-breakout entry ${f(st.entry)} · needs ${st.step === 1 ? `price to reach ${f(st.level)} (the breakout's stop)` : `a 1H close ${st.dir > 0 ? "above" : "below"} ${f(st.level)} (dip ${f(st.stop)}, cancel ${f(st.cancel)})`} until ${new Date(st.until * 1000).toISOString().slice(0, 16)}` : "no setup"}${s.second.events.length ? " | 24h: " + s.second.events.map((e) => `${e.type} ${e.dir > 0 ? "buy" : "sell"} ${f(e.price)}${e.r != null ? ` ${e.r.toFixed(2)}R` : ""}`).join(", ") : ""} | closed ${s.second.trades.length}${s.reverse.position ? ` | REVERSE open ${s.reverse.position.dir > 0 ? "buy" : "sell"} ${f(s.reverse.position.entry)} stop ${f(s.reverse.position.stop)} ${s.reverse.position.r.toFixed(2)}R` : ""}${s.reverse.events.length ? " | REVERSE 24h: " + s.reverse.events.map((e) => `${e.type} ${e.r != null ? e.r.toFixed(2) + "R" : ""}`).join(", ") : ""} | reverse closed ${s.reverse.trades.length}`);
      } catch (e) { out.problems.push(`${u.label}: Second entry: ${e.message}`); console.log(`   SECOND ${u.label}: FAILED ${e.message}`); }
    }
    out.symbols.push(s);
    const tick = (b) => (b ? "✅" : "❌");
    console.log(`${u.label.padEnd(5)} ${u.kind.padEnd(5)} ${String(+d.price.toPrecision(6)).padStart(10)} ${s.chg24 >= 0 ? "+" : ""}${s.chg24.toFixed(2)}% | ${trendLen}-day ${tr ? (tr.above ? "above" : "below") : "?"} → ${s.watching} | ${s.n}/4 now (${CHECKS.map((c) => tick(last.ok[c]) + NAMES[c]).join(" ")}${s.aplus ? " ⭐A+" : ""}) · day ${s.dayN.join("→")} | next ${side < 0 ? "close below" : "close above"} ${+level.toPrecision(6)} (${s.levelDistPct >= 0 ? "+" : ""}${s.levelDistPct.toFixed(2)}%)${position ? ` | IN A ${position.dir > 0 ? "LONG" : "SHORT"} entry ${+position.entry.toPrecision(6)} stop ${+position.stop.toPrecision(6)} ${position.r >= 0 ? "+" : ""}${position.r.toFixed(2)}R` : ""}${evs.length ? " | 24h: " + evs.map((e) => `${e.type}${e.dir < 0 ? " sell" : " buy"} ${+e.price.toPrecision(6)}${e.r != null ? ` ${e.r >= 0 ? "+" : ""}${e.r.toFixed(2)}R` : ""}`).join(", ") : ""}${s.live ? ` | paper since ${cfg.liveSince}: ${paper.n} trades, ${paper.wins} wins, ${paper.total >= 0 ? "+" : ""}${paper.total.toFixed(2)}R` : ""}`);
  } catch (e) { out.problems.push(`${u.label}: ${e.message}`); console.log(`${u.label}: FAILED ${e.message}`); }
}
// ranking: most checks agreeing on the last closed candle, then the best of the day, then A+, then the closest breakout level
const rank = out.symbols.filter((s) => s.side).sort((a, b) => b.n - a.n || b.dayMax - a.dayMax || (b.aplus - a.aplus) || Math.abs(a.levelDistPct) - Math.abs(b.levelDistPct));
out.top = rank.map((s) => s.name);
const live = out.symbols.filter((s) => s.paper);
out.paper = { n: live.reduce((a, s) => a + s.paper.n, 0), wins: live.reduce((a, s) => a + s.paper.wins, 0), total: live.reduce((a, s) => a + s.paper.total, 0), open: live.filter((s) => s.paper.open != null).map((s) => ({ name: s.label, r: s.paper.open })) };
console.log(`\nTOP: ${rank.slice(0, 5).map((s) => `${s.label} ${s.n}/4 ${s.watching}`).join(" · ")}`);
console.log(`PAPER (live symbols since ${cfg.liveSince}): ${out.paper.n} closed trades, ${out.paper.wins} wins, ${out.paper.total >= 0 ? "+" : ""}${out.paper.total.toFixed(2)}R${out.paper.open.length ? " · open: " + out.paper.open.map((o) => `${o.name} ${o.r >= 0 ? "+" : ""}${o.r.toFixed(2)}R`).join(", ") : ""}`);
if (out.problems.length) console.log("PROBLEMS: " + out.problems.join(" | "));
mkdirSync("scan", { recursive: true });
writeFileSync(join("scan", "scan.json"), JSON.stringify(out));
if (out.symbols.length < 5) { console.error("too few symbols scanned"); process.exit(1); }
