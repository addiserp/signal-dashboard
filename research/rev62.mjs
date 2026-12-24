// v62: numbers for the master switch. Old rule with half-size sells, last 2 years, and what the other rule does around 2 losses in a row.
import { createRequire } from "node:module";
const F = createRequire(import.meta.url)("./dfilters16.js"), now = Date.now() / 1000, YR = 365 * 86400, C = { feePct: 0.05, fundingPct: 0.01 };
async function klines(sym, interval, startMs) { const out = []; let end = Date.now(); for (let g = 0; g < 60; g++) { const p = await (await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=1000&endTime=${end}`)).json(); if (!p.length) break; out.unshift(...p); if (p[0][0] <= startMs || p.length < 1000) break; end = p[0][0] - 1; } return out.filter((k) => k[0] >= startMs).map((k) => ({ t: k[0] / 1000, o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })); }
function S(ts, risk = 1) { let e = 1, p = 1, dd = 0, run = 0, worst = 0; for (const t of [...ts].sort((a, b) => a.exitT - b.exitT)) { e *= 1 + t.r * risk / 100; p = Math.max(p, e); dd = Math.max(dd, 1 - e / p); run = t.r > 0 ? 0 : run + 1; worst = Math.max(worst, run); } const n = ts.length, w = ts.filter((t) => t.r > 0), l = ts.filter((t) => t.r <= 0), m = (a) => a.reduce((x, t) => x + t.r, 0) / (a.length || 1); return `n ${n} win ${(w.length / n * 100).toFixed(0)}% avg ${m(ts).toFixed(3)} (win ${m(w).toFixed(2)} loss ${m(l).toFixed(2)}) account ${((e - 1) * 100).toFixed(1)}% dd ${(dd * 100).toFixed(1)}% longest losing run ${worst}`; }

const YES = (a) => a.filter((t) => t.r > 0).length, avg = (a) => a.reduce((x, t) => x + t.r, 0) / (a.length || 1), P = { full: [], half: [], rev: [], both: [], afterN: [], afterR: [], restN: [], mir: [] };
for (const sym of ["BTCUSDT", "ETHUSDT", "ZECUSDT", "PAXGUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "LINKUSDT", "NEARUSDT", "DOGEUSDT", "ADAUSDT"]) {
  const c = (await klines(sym, "4h", Date.now() - 900 * 86400e3)).filter((x) => x.t + 14400 <= now), d = (await klines(sym, "1d", Date.now() - 1300 * 86400e3)).filter((x) => x.t + 86400 <= now);
  const X = F.context({ "4h": c, "1d": d }, "4h"), gold = sym === "PAXGUSDT", start = now - 2 * YR, main = ["BTCUSDT", "ETHUSDT", "ZECUSDT"].includes(sym);
  const old = F.runDonchian(X, { ...C, sides: sym === "ZECUSDT" || gold ? "long" : "both", startT: start }, gold ? 42 | 128 : 42 | 64), half = old.map((t) => ({ ...t, r: t.dir < 0 ? t.r / 2 : t.r }));
  const plain = F.runDonchian(X, { ...C, sides: "both", startT: start }, 0), rev = F.reverse(X, plain, { ...C, close: "trail", stopPct: 3 });
  console.log("ROW", sym, "normal, half-size sells:", S(half));
  if (!main) continue;
  P.full.push(...old); P.half.push(...half); P.rev.push(...rev);
  // the mirror: a reverse loss and the plain breakout trade it was made from
  for (const t of rev) { const q = plain.find((x) => x.t === t.t); if (q) P.mir.push([t.r > 0, q.r > 0]); }
  // two reverse losses in a row, both closed before the entry of the next normal / reverse trade
  const hot = (T) => { const z = rev.filter((x) => x.exitT < T).slice(-2); return z.length === 2 && z.every((x) => x.r <= 0); };
  for (const t of old) (hot(t.t) ? P.afterN : P.restN).push(t); for (const t of rev) if (hot(t.t)) P.afterR.push(t);
}
console.log("POOL normal full size", S(P.full)); console.log("POOL normal, half-size sells", S(P.half)); console.log("POOL reverse", S(P.rev));
const L = P.mir.filter((x) => !x[0]), W = P.mir.filter((x) => x[0]); console.log(`MIRROR reverse lost ${L.length}: the same breakout trade won ${L.filter((x) => x[1]).length}, lost too ${L.filter((x) => !x[1]).length} | reverse won ${W.length}: breakout won ${W.filter((x) => x[1]).length}, lost ${W.filter((x) => !x[1]).length}`);
for (const [k, a] of [["normal after 2 reverse losses", P.afterN], ["normal at other times", P.restN], ["reverse after 2 reverse losses", P.afterR]]) console.log("AFTER", k, "n", a.length, "won", YES(a), "avg", avg(a).toFixed(3));
