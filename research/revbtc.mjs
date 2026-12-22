// Reverse signal, BTC only: win % against the win % needed to break even
import { createRequire } from "node:module";
const F = createRequire(import.meta.url)("./dfilters16.js"), now = Date.now() / 1000, T = (y) => Date.UTC(y, 0, 1) / 1000;
async function klines(sym, interval, startMs) {
  const out = []; let end = Date.now();
  for (let g = 0; g < 200; g++) { const p = await (await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=1000&endTime=${end}`)).json(); if (!p.length) break; out.unshift(...p.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }))); end = p[0][0] - 1; if (p[0][0] < startMs || p.length < 1000) break; }
  const seen = new Set(); return out.filter((x) => !seen.has(x.t) && seen.add(x.t) && x.t * 1000 >= startMs);
}
const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0, C = { feePct: 0.05, fundingPct: 0.01 };
const c = (await klines("BTCUSDT", "4h", Date.UTC(2017, 7, 1))).filter((x) => x.t + 14400 <= now), d = (await klines("BTCUSDT", "1d", Date.UTC(2017, 6, 1))).filter((x) => x.t + 86400 <= now), X = F.context({ "4h": c, "1d": d }, "4h");
console.log("BTC", c.length, "candles from", new Date(c[0].t * 1000).toISOString().slice(0, 10), "to", new Date(c.at(-1).t * 1000).toISOString());
function line(name, ts) {
  const w = ts.filter((t) => t.r > 0).map((t) => t.r), l = ts.filter((t) => t.r <= 0).map((t) => t.r), aw = mean(w), al = -mean(l), wr = w.length / ts.length, be = al / (aw + al);
  let e = 1, p = 1, dd = 0; for (const t of [...ts].sort((a, b) => a.exitT - b.exitT)) { e = Math.max(0, e * (1 + t.r / 100)); p = Math.max(p, e); dd = Math.max(dd, 1 - e / p); }
  const m = mean(ts.map((t) => t.r)), se = Math.sqrt(mean(ts.map((t) => (t.r - m) ** 2)) / ts.length);
  console.log(`${name.padEnd(30)} n ${String(ts.length).padStart(4)} win ${(wr * 100).toFixed(1)}% need ${(be * 100).toFixed(1)}% avgWin +${aw.toFixed(2)} avgLoss -${al.toFixed(2)} avg ${m.toFixed(3)}±${(2 * se).toFixed(2)} total ${(m * ts.length).toFixed(0)}R worst ${Math.min(...ts.map((t) => t.r)).toFixed(1)} acct ${((e - 1) * 100).toFixed(0)}% dd ${(dd * 100).toFixed(0)}%`);
}
const V = [["trail", { stopPct: 4 }], ["trail", { stopPct: 3 }], ["trail", { stopPct: 2 }], ["trail", { safety: 1 }], ["trail", { safety: 2 }], ["trail", { safety: 3 }], ["first", { stopPct: 4 }], ["first", { stopPct: 3 }], ["first", { stopPct: 2 }], ["first", { safety: 1 }], ["first", { safety: 2 }], ["first", { safety: 3 }], ["first", { stopPct: 10 }], ["first", { stopPct: 20 }], ["first", { stopPct: 50 }], ["first", {}]];
const nm = ([k, o]) => `${k} ${o.stopPct ? o.stopPct + "%" : o.safety ? o.safety + "x" : "NO STOP"}`;
const sets = [["LIVE since 2018", 42 | 64, T(2018), "both"], ["LIVE since 2022", 42 | 64, T(2022), "both"], ["LIVE buys only (sold)", 42 | 64, T(2018), "long"], ["LIVE last 12 months", 42 | 64, now - 365 * 86400, "both"], ["PLAIN since 2018", 0, T(2018), "both"]];
for (const [lab, need, startT, sides] of sets) {
  const b = F.runDonchian(X, { ...C, sides, startT }, need); console.log("\n== " + lab); line("normal", b);
  for (const v of V) line(nm(v), F.reverse(X, b, { ...C, close: v[0], ...v[1] }));
}
const b = F.runDonchian(X, { ...C, sides: "both", startT: T(2018) }, 42 | 64), day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
console.log("\n== NO STOP: every trade, one at a time"); for (const t of F.reverse(X, b, { ...C, close: "first" })) console.log(`${t.dir > 0 ? "bought" : "sold  "} ${day(t.t)} at ${t.entry.toFixed(0)} -> ${day(t.exitT)} at ${t.exit.toFixed(0)} ${t.how} ${Math.round(t.bars / 6)} days ${(t.dir * (t.exit / t.entry - 1) * 100).toFixed(1)}% ${t.r.toFixed(1)}R`);
// each signal on its own (as if the others weren't there), so all of them are counted; worst price move against it
const by = new Map(c.map((x, i) => [x.t, i])), one = b.map((t) => { const r = F.reverse(X, [t], { ...C, close: "first" })[0], i = by.get(r.t), j = by.get(r.exitT); let w = 0; for (let k = i; k <= j; k++) w = Math.max(w, r.dir > 0 ? 1 - c[k].l / r.entry : c[k].h / r.entry - 1); return { ...r, w }; });
console.log("\n== NO STOP: all signals, each on its own"); line("first NO STOP", one);
for (const m of [0.1, 0.2, 0.5, 1]) console.log(`went more than ${m * 100}% against it: ${one.filter((t) => t.w > m).length} of ${one.length}`);
console.log("still open:", one.filter((t) => t.how === "open").length, "| held over 90 days:", one.filter((t) => t.bars > 540).length);
console.log("\n== by year, average R"); for (const v of V.slice(0, 12)) { const r = F.reverse(X, b, { ...C, close: v[0], ...v[1] }); console.log(nm(v).padEnd(12) + [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y) => { const t = r.filter((x) => x.t >= T(y) && x.t < T(y + 1)); return `${y}:${mean(t.map((x) => x.r)).toFixed(2)}/${Math.round(t.filter((x) => x.r > 0).length / t.length * 100)}%`; }).join("  ")); }
