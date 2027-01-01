// Paper test of the four signals on seven markets, side by side, whether a signal is switched on or not. No messages are sent from here.
// Runs every hour (.github/workflows/paper-test.yml) and writes paper-test.json, which lives on the branch "paper-data"; the app reads it from there.
// Closed trades are added once and never changed. MODE=backtest prints the last 2 years instead.
import { createRequire } from "node:module"; import { readFileSync, writeFileSync, existsSync } from "node:fs";
const require = createRequire(import.meta.url), F = require("../alerts/dfilters.js"), FILE = process.env.PAPER_FILE || "paper-test.json", BACK = process.env.MODE === "backtest", NOW = Math.floor(Date.now() / 1000);
export const START = Date.UTC(2026, 11, 26, 18) / 1000, RULES = ["second", "normal", "reverse", "sweep"];
const BEGIN = (rule) => rule === "sweep" ? Date.UTC(2027, 0, 1, 8) / 1000 : START;      // the sweep joined on 1 Jan 2027; nothing before that is counted
// shift: QQQ and SPY candles start at half past, so their clock runs 30 minutes late. fee: % per side, fund: % per 8 hours
const M = [
  { key: "BTC", name: "Bitcoin", spot: "BTCUSDT", sides: "both", fee: 0.05, fund: 0.01 }, { key: "ZEC", name: "Zcash", spot: "ZECUSDT", sides: "long", fee: 0.05, fund: 0.01 },
  { key: "QQQ", name: "QQQ (Nasdaq 100)", yahoo: "QQQ", sides: "long", fee: 0.05, fund: 0.01, shift: 1800 }, { key: "SPY", name: "S&P 500 (SPY)", yahoo: "SPY", sides: "long", fee: 0.05, fund: 0.01, shift: 1800 },
  { key: "GOLD", name: "Gold", spot: "PAXGUSDT", sides: "long", avg: 200, fee: 0.05, fund: 0.01 }, { key: "OIL", name: "Oil (WTI)", yahoo: "CL=F", sides: "long", fee: 0.05, fund: 0.01 },
  { key: "EURUSD", name: "EUR/USD", yahoo: "EURUSD=X", sides: "both", fee: 0.01, fund: 0.002 }];
const get = async (u) => { for (let i = 0; ; i++) try { const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); } catch (e) { if (i > 2) throw e; await new Promise((z) => setTimeout(z, 3000 * (i + 1))); } };
const spot = async (s, iv, pages) => { let all = [], end = ""; for (let g = 0; g < pages; g++) { const j = await get(`https://data-api.binance.vision/api/v3/klines?symbol=${s}&interval=${iv}&limit=1000${end}`); all = j.concat(all); if (j.length < 1000) break; end = `&endTime=${j[0][0] - 1}`; } return all.map((k) => ({ t: k[0] / 1000, o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })); };
const yahoo = async (s, iv, range) => { const r = (await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?interval=${iv}&range=${range}`)).chart.result[0], q = r.indicators.quote[0]; return r.timestamp.map((t, i) => ({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] || 0 })).filter((x) => [x.o, x.h, x.l, x.c].every((v) => v != null && v > 0)); };
const group = (a, sec) => { const m = new Map(); for (const x of a) { const t = Math.floor(x.t / sec) * sec, g = m.get(t); if (!g) m.set(t, { ...x, t }); else { g.h = Math.max(g.h, x.h); g.l = Math.min(g.l, x.l); g.c = x.c; g.v += x.v; } } return [...m.values()].sort((p, q) => p.t - q.t); };
async function load(m) {
  const now = NOW - (m.shift || 0); let h, c, d, px;
  if (m.spot) { h = await spot(m.spot, "1h", BACK ? 19 : 2); c = await spot(m.spot, "4h", BACK ? 6 : 1); d = await spot(m.spot, "1d", BACK ? 2 : 1); px = h[h.length - 1].c; }
  else { const raw = await yahoo(m.yahoo, "60m", "730d"); px = raw[raw.length - 1].c; h = group(raw.map((x) => ({ ...x, t: x.t - (m.shift || 0) })).filter((x) => x.t % 3600 === 0 && x.t + 3600 <= now), 3600); c = group(h, 14400); d = await yahoo(m.yahoo, "1d", "5y"); }
  h = h.filter((x) => x.t + 3600 <= now); c = c.filter((x) => x.t + 14400 <= now); d = d.filter((x) => x.t + 86400 <= NOW);
  if (h.length < 300 || c.length < 240 || d.length < 60) throw new Error(`too little data: ${h.length} / ${c.length} / ${d.length}`);
  return { h, c, d, px };
}
// Sweep (paper only, research/video69.mjs). A 4H candle goes past yesterday's high or low and closes back inside. Within 12 candles a close past the last swing point the other way = entry
// at the next open, only on the side of the daily average. Stop: the end of the sweep. Target: 2 times the risk. Closed candles only.
function sweep(m, c, d, side, sh) {
  const T = [], day = (t) => Math.floor(t / 86400), piv = 3; let sw = null, pos = null, pen = null, hi = null, lo = null, y = -1;
  for (let k = 20; k < c.length; k++) { const x = c[k];
    if (pen) { const risk = pen.dir * (x.o - pen.stop); if (risk > x.o * 0.001) pos = { ...pen, entry: x.o, stop0: pen.stop, entryT: x.t, target: x.o + pen.dir * risk * 2 }; pen = null; }
    if (pos) { const up = pos.dir > 0, hs = up ? x.l <= pos.stop : x.h >= pos.stop, ht = up ? x.h >= pos.target : x.l <= pos.target; if (hs || ht) { T.push({ dir: pos.dir, t: pos.entryT, exitT: x.t, entry: pos.entry, stop0: pos.stop0, exit: hs ? (up ? Math.min(x.o, pos.stop) : Math.max(x.o, pos.stop)) : pos.target }); pos = null; } }      // both in one candle: the stop counts
    const q = k - piv; let ph = true, pl = true; for (let j = q - piv; j <= k; j++) { if (c[j].h > c[q].h) ph = false; if (c[j].l < c[q].l) pl = false; } if (ph) hi = c[q].h; if (pl) lo = c[q].l;
    while (y + 1 < d.length && day(d[y + 1].t) < day(x.t + sh)) y++; if (y < 0) continue; const Y = d[y];      // the last finished day before this candle
    if (x.l < Y.l && x.c > Y.l) sw = { dir: 1, k, ex: x.l, lv: hi }; else if (x.h > Y.h && x.c < Y.h) sw = { dir: -1, k, ex: x.h, lv: lo }; if (!sw) continue;
    sw.ex = sw.dir > 0 ? Math.min(sw.ex, x.l) : Math.max(sw.ex, x.h); if (k - sw.k > 12) { sw = null; continue; }
    if (sw.lv && k > sw.k && (sw.dir > 0 ? x.c > sw.lv : x.c < sw.lv)) { if (!pos && side(x.t + 14400 + sh) === sw.dir && (m.sides === "both" || sw.dir > 0)) pen = { dir: sw.dir, stop: sw.ex }; sw = null; } }
  return { trades: T, position: pos };
}
function runs(m, { h, c, d }) {
  const X = F.context({ "4h": c, "1d": d }, "4h"), n = m.avg || 50, cl = d.map((x) => x.c), sh = m.shift || 0; let p = -1, sum = 0; const sma = cl.map((v, i) => { sum += v; if (i >= n) sum -= cl[i - n]; return i >= n - 1 ? sum / n : null; });
  const side = (t) => { if (p >= d.length || p < 0 || d[p].t + 86400 > t) p = 0; while (p + 1 < d.length && d[p + 1].t + 86400 <= t) p++; return d[p].t + 86400 <= t && sma[p] != null ? Math.sign(cl[p] - sma[p]) : 0; };
  return { second: F.replaySecond(X, h, { sides: "both" }), normal: F.replayDonchian(X, { need: 42, plus: 0, sides: m.sides, allow: (k, dir) => side(c[k].t + 14400 + sh) === dir }), reverse: F.replayReverse(X, { stopPct: 3, sides: "both" }), sweep: sweep(m, c, d, side, sh) };
}
const net = (m, rule, dir, entry, stop0, exit, hours) => ((dir * (exit - entry)) - (m.fee / 100 * (entry + exit) + m.fund / 100 * hours / 8 * entry)) / Math.abs(entry - stop0) * (rule === "normal" && dir < 0 ? 0.5 : 1);      // Normal sells half size
const rsi = (c) => { let g = 0, l = 0; for (let i = 1; i < c.length; i++) { const x = c[i].c - c[i - 1].c, u = Math.max(0, x), d = Math.max(0, -x); if (i <= 14) { g += u / 14; l += d / 14; } else { g = (g * 13 + u) / 14; l = (l * 13 + d) / 14; } } return l ? 100 - 100 / (1 + g / l) : 100; };
const num = (x) => +x.toPrecision(7), stat = (L) => { let e = 1, p = 1, dd = 0; for (const x of [...L].sort((a, b) => a.exitT - b.exitT)) { e *= 1 + x.net / 100; p = Math.max(p, e); dd = Math.max(dd, 1 - e / p); } return [L.length, Math.round(100 * L.filter((x) => x.net > 0).length / (L.length || 1)), +((e - 1) * 100).toFixed(1), +(dd * 100).toFixed(1)]; };
let J = { start: START, note: "Paper test of four signals after fees, in R (1R = the amount risked). Closed trades are never changed. Written by paper/markets.mjs.", markets: {}, trades: [] };
if (!BACK && existsSync(FILE)) J = { ...J, ...JSON.parse(readFileSync(FILE, "utf8")), note: J.note };
let ok = 0;
for (const m of M) try {
  const D = await load(m), R = runs(m, D), hrs = (t) => (t.exitT - t.t) / 3600 + 1, sh = m.shift || 0;
  if (BACK) { const from = Math.max(NOW - 2 * 365 * 86400, D.c[210].t); for (const rule of RULES) { const T = R[rule].trades.filter((t) => t.t >= from).map((t) => ({ ...t, net: net(m, rule, t.dir, t.entry, t.stop0, t.exit, hrs(t)) })); console.log("TEST", m.key.padEnd(7), rule.padEnd(8), JSON.stringify(stat(T)), "buys", JSON.stringify(stat(T.filter((t) => t.dir > 0))), "sells", JSON.stringify(stat(T.filter((t) => t.dir < 0))), "from", new Date(from * 1000).toISOString().slice(0, 10)); } ok++; continue; }
  const K = { name: m.name, price: num(D.px), at: D.h[D.h.length - 1].t + 3600 + sh, open: {}, last: {}, rsi: Math.round(rsi(D.c)) };
  for (const rule of RULES) {
    K.last[rule] = R[rule].trades.slice(-5).map((t) => +net(m, rule, t.dir, t.entry, t.stop0, t.exit, hrs(t)).toFixed(2));
    for (const t of R[rule].trades) if (t.t + sh >= BEGIN(rule) && !J.trades.some((x) => x.m === m.key && x.rule === rule && x.t === t.t + sh)) { J.trades.push({ m: m.key, rule, dir: t.dir, t: t.t + sh, exitT: t.exitT + sh, entry: num(t.entry), stop0: num(t.stop0), exit: num(t.exit), net: +net(m, rule, t.dir, t.entry, t.stop0, t.exit, hrs(t)).toFixed(3) }); console.log("closed", m.key, rule); }
    const p = R[rule].position; K.open[rule] = p && p.entryT + sh >= BEGIN(rule) ? { dir: p.dir, t: p.entryT + sh, entry: num(p.entry), stop: num(p.stop), ...(p.target ? { target: num(p.target) } : {}), r: +net(m, rule, p.dir, p.entry, p.stop0, D.px, (NOW - p.entryT) / 3600).toFixed(2) } : null;
  }
  J.markets[m.key] = K; ok++; console.log(m.key, K.price, "last 1H close", new Date(K.at * 1000).toISOString(), RULES.map((r) => r + " " + (K.open[r] ? K.open[r].dir + " " + K.open[r].r + "R" : "-")).join(", "));
} catch (e) { console.log(`::warning title=${m.key}::${e.message}`); if (BACK) console.log(e.stack); }
if (!ok) process.exit(1);
if (!BACK) { J.updated = NOW; J.trades.sort((a, b) => a.exitT - b.exitT); writeFileSync(FILE, `{\n "start": ${START},\n "updated": ${NOW},\n "note": ${JSON.stringify(J.note)},\n "markets": {\n${M.filter((m) => J.markets[m.key]).map((m) => `  ${JSON.stringify(m.key)}: ${JSON.stringify(J.markets[m.key])}`).join(",\n")}\n },\n "trades": [${J.trades.map((t) => "\n  " + JSON.stringify(t)).join(",")}\n ]\n}\n`); }
