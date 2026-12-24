// two years at most: current live rule against the reverse signal (3% stop, trailing exit)
// 1) find the filter switches behind the user's screenshot (BTC, 24 Dec 2025 - 24 Dec 2026)  2) test the reverse, 3% stop, trailing exit over 5 years
import { createRequire } from "node:module";
const F = createRequire(import.meta.url)("./dfilters16.js"), now = Date.now() / 1000, YR = 365 * 86400, C = { feePct: 0.05, fundingPct: 0.01 };
async function klines(sym, interval, startMs) { const out = []; let end = Date.now(); for (let g = 0; g < 60; g++) { const p = await (await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=1000&endTime=${end}`)).json(); if (!p.length) break; out.unshift(p.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }))); end = p[0][0] - 1; if (p[0][0] < startMs || p.length < 1000) break; } const s = new Set(); return out.flat().filter((x) => !s.has(x.t) && s.add(x.t)); }
const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
function S(ts, risk = 2) { let e = 1, p = 1, dd = 0; for (const t of [...ts].sort((a, b) => a.exitT - b.exitT)) { e = Math.max(0, e * (1 + t.r * risk / 100)); p = Math.max(p, e); dd = Math.max(dd, 1 - e / p); } const w = ts.filter((t) => t.r > 0), l = ts.filter((t) => t.r <= 0), m = mean(ts.map((t) => t.r)); return { n: ts.length, win: w.length / ts.length * 100, avg: m, se: 2 * Math.sqrt(mean(ts.map((t) => (t.r - m) ** 2)) / ts.length), aw: mean(w.map((t) => t.r)), al: mean(l.map((t) => t.r)), acct: (e - 1) * 100, dd: dd * 100 }; }
const f = (s) => `n ${s.n} win ${s.win.toFixed(0)}% avg ${s.avg >= 0 ? "+" : ""}${s.avg.toFixed(3)}±${s.se.toFixed(2)} (win +${s.aw.toFixed(2)} loss ${s.al.toFixed(2)}) account ${s.acct.toFixed(0)}% dd -${s.dd.toFixed(0)}%`;
const D = {}; async function ctx(sym) { if (D[sym]) return D[sym]; const c = (await klines(sym, "4h", Date.UTC(2017, 7, 1))).filter((x) => x.t + 14400 <= now), d = (await klines(sym, "1d", Date.UTC(2017, 6, 1))).filter((x) => x.t + 86400 <= now); return D[sym] = F.context({ "4h": c, "1d": d }, "4h"); }
const LIVE = 42 | 64, R = { close: "trail", stopPct: 3 }, pool = {}, add = (k, t) => (pool[k] = pool[k] || []).push(...t);
for (const sym of ["BTCUSDT", "ETHUSDT", "ZECUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "LINKUSDT", "NEARUSDT"]) {
  const X = await ctx(sym);
  for (const y of [1, 2]) {
    const T = (m, s) => F.runDonchian(X, { ...C, sides: s, startT: now - y * YR }, m), live = T(LIVE, sym === "ZECUSDT" ? "long" : "both"), plain = T(0, "both"), lb = T(LIVE, "both");
    const rows = { "current live rule": live, "reverse of plain breakout": F.reverse(X, plain, { ...C, ...R }), "reverse of live rule": F.reverse(X, lb, { ...C, ...R }) };
    for (const k in rows) { console.log("ROW", sym, y + "y", k.padEnd(26), f(S(rows[k]))); add(y + "y " + k, rows[k]); if (["BTCUSDT", "ETHUSDT", "ZECUSDT"].includes(sym)) add(y + "y 3 alert coins " + k, rows[k]); }
    if (y === 2) { const old = plain.filter((t) => t.t < now - YR); console.log("ROW", sym, "year before last: reverse", f(S(F.reverse(X, old, { ...C, ...R }))), "| live", f(S(live.filter((t) => t.t < now - YR)))); }
  }
}
for (const k in pool) console.log("POOL", k.padEnd(50), f(S(pool[k], 1)));
