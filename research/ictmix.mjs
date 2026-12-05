// Research: our live rule (Donchian breakout + Trend lines + Volume + Oscillators + 50-day side) combined with ideas
// from "Every trading strategy explained" (ICT/SMC): where to enter (retest, fair value gap, OTE) and extra
// triggers (liquidity sweep before the breakout, displacement gap). 4H, 2018 → now, fees 0.05%/side + funding.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const F = require("./dfilters16.js");
const B = Object.fromEntries(F.KEYS.map((k, b) => [k, 1 << b]));
const NEED = B.rays | B.volume | B.osc | B.above50;
const maskOf = (ck) => F.KEYS.reduce((m, k, b) => (ck[k] ? m | (1 << b) : m), 0);
async function klines(sym, interval, startMs) {
  const out = []; let end = Date.now();
  for (let g = 0; g < 200; g++) {
    let page = null;
    for (const b of ["https://data-api.binance.vision/api/v3/klines", "https://api.binance.com/api/v3/klines"]) { try { const r = await fetch(`${b}?symbol=${sym}&interval=${interval}&limit=1000&endTime=${end}`); if (r.ok) { page = await r.json(); break; } } catch {} }
    if (!page || !page.length) break;
    out.unshift(...page.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })));
    if (page[0][0] <= startMs || page.length < 1000) break; end = page[0][0] - 1;
  }
  const seen = new Set(); return out.filter((x) => !seen.has(x.t) && seen.add(x.t) && x.t * 1000 >= startMs);
}
// bullish gap made by candle j: low of j above high of j-2 (bearish: high of j below low of j-2)
function fvgAt(c, j, dir) {
  if (j < 2) return null;
  if (dir > 0 && c[j].l > c[j - 2].h) return { lo: c[j - 2].h, hi: c[j].l };
  if (dir < 0 && c[j].h < c[j - 2].l) return { lo: c[j].h, hi: c[j - 2].l };
  return null;
}
// a liquidity sweep in the 20 candles before k: a wick beyond the prior 20-candle low (high for sells) that closed back inside
function sweptBefore(c, k, dir) {
  for (let j = k - 20; j < k; j++) {
    if (j < 21) continue;
    let lo = Infinity, hi = -Infinity; for (let m = j - 20; m < j; m++) { lo = Math.min(lo, c[m].l); hi = Math.max(hi, c[m].h); }
    if (dir > 0 && c[j].l < lo && c[j].c > lo) return true;
    if (dir < 0 && c[j].h > hi && c[j].c < hi) return true;
  }
  return false;
}
function sim(X, sides, model, trig = "none", wait = 6) {
  const { c } = X, trades = []; let pos = null, pend = null, signals = 0;
  const close = (k, price) => {
    const bars = k - pos.k0, risk = Math.abs(pos.entry - pos.stop0);
    const cost = pos.entry * (0.001 + 0.0001 * bars * 4 / 8);
    trades.push({ t: c[pos.k0].t, dir: pos.dir, r: (pos.dir * (price - pos.entry) - cost) / risk });
    pos = null;
  };
  for (let k = 211; k < c.length; k++) {
    const x = c[k];
    if (pend && !pos) {
      const p = pend;
      if (p.kind === "market") {
        if (p.dir > 0 ? x.o > p.stop : x.o < p.stop) pos = { dir: p.dir, entry: x.o, stop: p.stop, stop0: p.stop, k0: k };
        pend = null;
      } else {
        const touched = p.dir > 0 ? x.l <= p.lim : x.h >= p.lim, dead = p.dir > 0 ? x.l <= p.stop : x.h >= p.stop;
        if (touched) { const e = p.dir > 0 ? Math.min(x.o, p.lim) : Math.max(x.o, p.lim); pos = { dir: p.dir, entry: e, stop: p.stop, stop0: p.stop, k0: k }; pend = null; }
        else if (dead || k > p.until) pend = null;
      }
    }
    if (pos) {
      if (pos.dir > 0 && x.l <= pos.stop) close(k, Math.min(x.o, pos.stop));
      else if (pos.dir < 0 && x.h >= pos.stop) close(k, Math.max(x.o, pos.stop));
    }
    if (pos) { pos.stop = pos.dir > 0 ? Math.max(pos.stop, X.lo10[k]) : Math.min(pos.stop, X.hi10[k]); continue; }
    if (pend) continue;
    for (const dir of sides === "both" ? [1, -1] : [1]) {
      if (dir > 0 ? !(x.c > X.hi20[k]) : !(x.c < X.lo20[k])) continue;
      const ck = F.checks(X, k, dir); if ((maskOf(ck) & NEED) !== NEED) continue;
      const gap = fvgAt(c, k, dir) || fvgAt(c, k - 1, dir);
      if (trig === "sweep" && !sweptBefore(c, k, dir)) continue;
      if (trig === "gap" && !gap) continue;
      signals++;
      const A = X.atr[k], stop = dir > 0 ? x.c - 2 * A : x.c + 2 * A, level = dir > 0 ? X.hi20[k] : X.lo20[k];
      let lim = null;
      if (model === "retest") lim = level;
      if (model === "fvg" || model === "fvgOnly") lim = gap ? (gap.lo + gap.hi) / 2 : null;
      if (model === "ote") { const lo = X.lo20[k], hi = x.h, hiS = X.hi20[k], loS = x.l; lim = dir > 0 ? hi - 0.705 * (hi - lo) : loS + 0.705 * (hiS - loS); }
      if (model === "fvgOnly" && lim == null) break;
      // a limit must sit between the stop and the signal close; otherwise: gap model falls back to next open, the others skip
      if (lim != null && (dir > 0 ? lim <= stop || lim >= x.c : lim >= stop || lim <= x.c)) lim = model === "fvg" ? null : undefined;
      if (lim === undefined || (lim == null && (model === "retest" || model === "ote"))) break;
      pend = lim == null || model === "market" ? { kind: "market", dir, stop } : { kind: "limit", dir, stop, lim, until: k + wait };
      break;
    }
  }
  if (pos) close(c.length - 1, c[c.length - 1].c);
  return { trades, signals };
}
function stats(tr) {
  if (!tr.length) return null;
  const s = [...tr].sort((a, b) => a.t - b.t); let eq = 1, peak = 1, dd = 0, tot = 0, w = 0;
  for (const t of s) { tot += t.r; if (t.r > 0) w++; eq *= 1 + 0.01 * t.r; peak = Math.max(peak, eq); dd = Math.max(dd, 1 - eq / peak); }
  return { n: s.length, avg: tot / s.length, tot, win: w / s.length, ret: (eq - 1) * 100, dd: dd * 100 };
}
const f = (s) => s ? `${String(s.n).padStart(4)} tr  win ${(s.win * 100).toFixed(0).padStart(2)}%  ${(s.avg >= 0 ? "+" : "") + s.avg.toFixed(2)}R  total ${s.tot.toFixed(0).padStart(4)}R  acct ${s.ret.toFixed(0).padStart(5)}%  DD ${s.dd.toFixed(0).padStart(2)}%` : "   0 tr";
const T = (y) => Date.UTC(y, 0, 1) / 1000;
const VARS = [
  ["A  live rule, enter next open", "market", "none"],
  ["B  … enter on retest of breakout level", "retest", "none"],
  ["C  … enter at gap middle, else next open", "fvg", "none"],
  ["D  … only if a gap formed, enter at gap middle", "fvgOnly", "none"],
  ["E  … enter at OTE 70.5% of the breakout leg", "ote", "none"],
  ["F  … only if a liquidity sweep came first", "market", "sweep"],
  ["G  … only if the breakout left a gap (displacement)", "market", "gap"],
  ["H  … sweep first + enter at gap middle", "fvg", "sweep"],
];
const all = {}, half = {};
const now = Date.now() / 1000;
for (const [sym, sides] of [["BTCUSDT", "both"], ["ETHUSDT", "both"], ["SOLUSDT", "both"], ["ZECUSDT", "long"]]) {
  const c = (await klines(sym, "4h", Date.UTC(2017, 8, 1))).filter((x) => x.t + 14400 <= now), d = (await klines(sym, "1d", Date.UTC(2017, 0, 1))).filter((x) => x.t + 86400 <= now);
  const X = F.context({ "4h": c, "1d": d }, "4h");
  console.log(`\n===== ${sym} (${sides}) =====`);
  for (const [name, model, trig] of VARS) {
    const { trades, signals } = sim(X, sides, model, trig); const tr = trades.filter((t) => t.t >= T(2018));
    (all[name] = all[name] || []).push(...tr);
    (half[name] = half[name] || { a: [], b: [] }); half[name].a.push(...tr.filter((t) => t.t < T(2022))); half[name].b.push(...tr.filter((t) => t.t >= T(2022)));
    console.log(`${name.padEnd(52)} ${f(stats(tr))}  filled ${signals ? Math.round(100 * trades.length / signals) : 0}%`);
  }
}
console.log("\n===== ALL FOUR COINS TOGETHER =====");
for (const [name] of VARS) { const a = stats(half[name].a), b = stats(half[name].b); console.log(`${name.padEnd(52)} ${f(stats(all[name]))}  | 2018-21 ${a ? a.avg.toFixed(2) : "-"}R · 2022-now ${b ? b.avg.toFixed(2) : "-"}R`); }
// random prices (candles from a fine path), same rules: what each entry model shows with no real trends
function rw(n, seed, sub = 48) {
  let a = seed >>> 0; const r = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const g = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const out = []; let p = 30000, t = T(2018); const sd = 0.018 / Math.sqrt(sub);
  for (let i = 0; i < n; i++) { const o = p; let h = p, l = p; for (let j = 0; j < sub; j++) { p *= Math.exp(sd * g()); h = Math.max(h, p); l = Math.min(l, p); } out.push({ t, o, h, l, c: p, v: 1000 * Math.exp(0.5 * g()) }); t += 14400; }
  return out;
}
console.log("\n===== RANDOM PRICES (24 × 5,000 4H candles, no real trends) =====");
const nul = {};
for (let q = 0; q < 24; q++) {
  const c = rw(5000, 101 + q * 37), d = [];
  for (let i = 0; i + 6 <= c.length; i += 6) { const g = c.slice(i, i + 6); d.push({ t: g[0].t, o: g[0].o, h: Math.max(...g.map((x) => x.h)), l: Math.min(...g.map((x) => x.l)), c: g[5].c, v: g.reduce((s, x) => s + x.v, 0) }); }
  const X = F.context({ "4h": c, "1d": d }, "4h");
  for (const [name, model, trig] of VARS) (nul[name] = nul[name] || []).push(...sim(X, "both", model, trig).trades);
}
for (const [name] of VARS) console.log(`${name.padEnd(52)} ${f(stats(nul[name]))}`);
