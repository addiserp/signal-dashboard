// numbers shown in the app and in every alert (v61): last 2 years, main strategy (reverse, 3% stop, moving closing price) against the old rule.
// Also proves that the live replay (replayReverse) makes exactly the trades of the backtest (reverse).
import { createRequire } from "node:module";
const F = createRequire(import.meta.url)("./dfilters16.js"), now = Date.now() / 1000, YR = 365 * 86400, C = { feePct: 0.05, fundingPct: 0.01 };
async function klines(sym, interval, startMs) { const out = []; let end = Date.now(); for (let g = 0; g < 60; g++) { const p = await (await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=1000&endTime=${end}`)).json(); if (!p.length) break; out.unshift(...p); if (p[0][0] <= startMs || p.length < 1000) break; end = p[0][0] - 1; } return out.filter((k) => k[0] >= startMs).map((k) => ({ t: k[0] / 1000, o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })); }
function S(ts, risk = 1) { let e = 1, p = 1, dd = 0, run = 0, worst = 0; for (const t of [...ts].sort((a, b) => a.exitT - b.exitT)) { e *= 1 + t.r * risk / 100; p = Math.max(p, e); dd = Math.max(dd, 1 - e / p); run = t.r > 0 ? 0 : run + 1; worst = Math.max(worst, run); } const n = ts.length, w = ts.filter((t) => t.r > 0), l = ts.filter((t) => t.r <= 0), m = (a) => a.reduce((x, t) => x + t.r, 0) / (a.length || 1); return `n ${n} win ${(w.length / n * 100).toFixed(0)}% avg ${m(ts).toFixed(3)} (win ${m(w).toFixed(2)} loss ${m(l).toFixed(2)}) account ${((e - 1) * 100).toFixed(1)}% dd ${(dd * 100).toFixed(1)}% longest losing run ${worst}`; }
const pool = {}, add = (k, t) => (pool[k] = pool[k] || []).push(...t);
for (const sym of ["BTCUSDT", "ETHUSDT", "ZECUSDT", "PAXGUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "LINKUSDT", "NEARUSDT", "DOGEUSDT", "ADAUSDT"]) {
  const c = (await klines(sym, "4h", Date.now() - 900 * 86400e3)).filter((x) => x.t + 14400 <= now), d = (await klines(sym, "1d", Date.now() - 1300 * 86400e3)).filter((x) => x.t + 86400 <= now);
  const X = F.context({ "4h": c, "1d": d }, "4h"), gold = sym === "PAXGUSDT", start = now - 2 * YR;
  const rev = F.reverse(X, F.runDonchian(X, { ...C, sides: "both", startT: start }, 0), { ...C, close: "trail", stopPct: 3 }), old = F.runDonchian(X, { ...C, sides: sym === "ZECUSDT" || gold ? "long" : "both", startT: start }, gold ? 42 | 128 : 42 | 64);
  console.log("ROW", sym, "reverse:", S(rev)); console.log("ROW", sym, "old rule:", S(old));
  if (sym === "BTCUSDT" || sym === "ETHUSDT" || sym === "ZECUSDT") { add("reverse", rev); add("old", old); }
  const R = F.replayReverse(X, { stopPct: 3 }), full = F.reverse(X, F.replayDonchian(X, { sides: "both" }).trades.concat(R.position ? [] : []), { ...C, close: "trail", stopPct: 3 }), live = R.trades.filter((t) => full.some((q) => q.t === t.t));
  const bad = full.filter((q) => { const t = R.trades.find((x) => x.t === q.t); return !t || Math.abs(t.exit - q.exit) > 1e-9 || t.exitT !== q.exitT || t.how !== q.how || t.dir !== q.dir; });
  console.log("ROW", sym, `live replay = backtest: ${bad.length ? "NO, " + bad.length + " differ" : "yes"} (${full.length} trades)`, "now:", R.position ? `open ${R.position.dir} since ${new Date(R.position.entryT * 1000).toISOString()} entry ${R.position.entry} stop ${R.position.stop} close ${R.position.target}` : R.pending ? "pending" : R.waits ? "waits " + JSON.stringify(R.waits) : "flat");
  const O = F.replayDonchian(X, { need: 42, sides: "both" }); void O;
}
for (const k in pool) console.log("POOL", k, S(pool[k]));
