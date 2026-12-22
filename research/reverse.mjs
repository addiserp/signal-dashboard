// Reverse signal on history: do the opposite of every signal, close where the normal trade's stop is hit. 4H, buy + sell signals, fees 0.05%/side + funding.
import { createRequire } from "node:module";
const F = createRequire(import.meta.url)("./dfilters16.js");
const T = (y) => Date.UTC(y, 0, 1) / 1000, now = Date.now() / 1000;
async function klines(sym, interval, startMs) {
  const out = []; let end = Date.now();
  for (let g = 0; g < 200; g++) { const p = await (await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=1000&endTime=${end}`)).json(); if (!p.length) break; out.unshift(...p.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }))); if (p[0][0] <= startMs || p.length < 1000) break; end = p[0][0] - 1; }
  const seen = new Set(); return out.filter((x) => !seen.has(x.t) && seen.add(x.t) && x.t * 1000 >= startMs);
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1), s2 = (x) => (x >= 0 ? "+" : "") + x.toFixed(2);
function st(ts, risk = 1) { let e = 1, p = 1, dd = 0; for (const t of [...ts].sort((a, b) => a.exitT - b.exitT)) { e = Math.max(0, e * (1 + risk / 100 * t.r)); p = Math.max(p, e); dd = Math.max(dd, 1 - e / p); } return `${String(ts.length).padStart(4)} tr win ${(100 * ts.filter((t) => t.r > 0).length / ts.length).toFixed(0).padStart(2)}% ${s2(mean(ts.map((t) => t.r)))}R worst ${Math.min(...ts.map((t) => t.r)).toFixed(1)}R acct ${(100 * (e - 1)).toFixed(0)}% DD ${(100 * dd).toFixed(0)}%`; }
const V = ["trail", "first"].flatMap((close) => [...[4, 3, 2].map((stopPct) => ({ close, stopPct })), ...[0, 1, 2, 3].map((safety) => ({ close, safety }))]), nm = (v) => `rev ${v.close} ${v.stopPct ? v.stopPct + "% stop" : "own " + (v.safety || "none")}`;
const C = { feePct: 0.05, fundingPct: 0.01 }, coins = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "ZECUSDT", "BNBUSDT", "XRPUSDT", "PAXGUSDT"], pool = {}, free = {};
for (const sym of coins) {
  const c = (await klines(sym, "4h", Date.UTC(2017, 8, 1))).filter((x) => x.t + 14400 <= now), d = (await klines(sym, "1d", Date.UTC(2017, 0, 1))).filter((x) => x.t + 86400 <= now), X = F.context({ "4h": c, "1d": d }, "4h");
  for (const [lab, need] of [["LIVE", sym === "PAXGUSDT" ? 42 | 128 : 42 | 64], ["PLAIN", 0]]) {
    const b = F.runDonchian(X, { ...C, sides: "both", startT: T(2018) }, need), rk = b.map((t) => Math.abs(t.entry - t.stop0) / t.entry * 100).sort((x, y) => x - y); console.log(`normal stop distance: median ${rk[rk.length >> 1].toFixed(1)}%`); console.log(`\n== ${sym} ${lab}\nnormal            ${st(b)}`);
    const add = (k, ts) => { if (sym !== "PAXGUSDT") (pool[lab + "|" + k] = pool[lab + "|" + k] || []).push(...ts); }; add("normal", b);
    for (const v of V) { if (v.stopPct && sym !== 'PAXGUSDT') (free[lab + '|' + nm(v)] = free[lab + '|' + nm(v)] || []).push(...F.reverse(X, b, { feePct: 0, fundingPct: 0, ...v })); const r = F.reverse(X, b, { ...C, ...v }); add(nm(v), r); console.log(`${nm(v).padEnd(17)} ${st(r)}`); }
  }
}
console.log("\n== SIX COINS TOGETHER: average R by year of entry");
console.log("".padEnd(24) + [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y) => String(y).padStart(7)).join("") + "     all");
for (const [k, ts] of Object.entries(pool)) console.log(k.padEnd(24) + [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y) => s2(mean(ts.filter((t) => t.t >= T(y) && t.t < T(y + 1)).map((t) => t.r))).padStart(7)).join("") + `   ${s2(mean(ts.map((t) => t.r)))}R/${ts.length}`);
console.log("\n== which signals are reversed (LIVE, six coins)"); for (const v of ["rev trail 4% stop", "rev trail 3% stop", "rev trail 2% stop", "rev first 3% stop"]) for (const dir of [1, -1]) { const t = pool["LIVE|" + v].filter((x) => x.dir === dir); console.log(`${v}: ${dir > 0 ? "SELL signals bought" : "BUY signals sold"} ${st(t)}`); }

console.log("\n== the % stops without any fees or funding (LIVE + PLAIN, six coins): is there an edge before costs?");
for (const [k, ts] of Object.entries(free)) console.log(k.padEnd(24), st(ts));
