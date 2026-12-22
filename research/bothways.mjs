// Plan: at every normal signal open BOTH directions, same size. Reverse: takes profit at 0.75 of the normal stop distance, stopped at 0.5 of the normal take profit.
// All results in R of the normal trade (1R = distance entry -> normal stop). Fees 0.05%/side + funding on both legs. 1h candles decide what was hit first; both in one candle = the stop.
import { createRequire } from "node:module";
const F = createRequire(import.meta.url)("./dfilters16.js"), now = Date.now() / 1000, T = (y) => Date.UTC(y, 0, 1) / 1000;
async function klines(sym, interval, startMs) {
  const out = []; let end = Date.now();
  for (let g = 0; g < 200; g++) { let p; for (let a = 0; ; a++) try { p = await (await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=1000&endTime=${end}`)).json(); break; } catch (e) { if (a > 4) throw e; await new Promise((r) => setTimeout(r, 2000)); } if (!p.length) break; out.unshift(p.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }))); end = p[0][0] - 1; if (p[0][0] < startMs || p.length < 1000) break; }
  const seen = new Set(); return out.flat().filter((x) => !seen.has(x.t) && seen.add(x.t) && x.t * 1000 >= startMs);
}
const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0, C = { feePct: 0.05, fundingPct: 0.01 };
const cost = (e, x, hrs, risk) => (0.0005 * (e + x) + 0.0001 * hrs / 8 * e) / risk;
function stat(rs) {      // rs = [{r, x}] ; x = exit time
  const s = [...rs].sort((a, b) => a.x - b.x), v = rs.map((z) => z.r), m = mean(v), se = Math.sqrt(mean(v.map((q) => (q - m) ** 2)) / v.length); let e = 1, p = 1, dd = 0;
  for (const z of s) { e = Math.max(0, e * (1 + z.r / 100)); p = Math.max(p, e); dd = Math.max(dd, 1 - e / p); }
  const w = v.filter((q) => q > 0), l = v.filter((q) => q <= 0);
  return `win ${(w.length / v.length * 100).toFixed(0)}% +${mean(w).toFixed(2)}/${mean(l).toFixed(2)} avg ${m >= 0 ? "+" : ""}${m.toFixed(3)}±${(2 * se).toFixed(2)} worst ${Math.min(...v).toFixed(2)} acct ${((e - 1) * 100).toFixed(0)}% dd ${(dd * 100).toFixed(0)}%`;
}
const pool = {};
for (const sym of ["BTCUSDT", "ETHUSDT", "SOLUSDT", "ZECUSDT", "BNBUSDT", "XRPUSDT"]) {
  const c = (await klines(sym, "4h", Date.UTC(2017, 7, 1))).filter((x) => x.t + 14400 <= now), d = (await klines(sym, "1d", Date.UTC(2017, 6, 1))).filter((x) => x.t + 86400 <= now), h = await klines(sym, "1h", Date.UTC(2018, 0, 1));
  const X = F.context({ "4h": c, "1d": d }, "4h"), b = F.runDonchian(X, { ...C, sides: "both", startT: T(2018) }, 42 | 64);
  let hi = 0; const start = b.map((t) => { while (hi < h.length && h[hi].t < t.t) hi++; return hi; });
  // first touch of level (up/down) for each trade
  const norm = b.map((t) => ({ r: t.r, x: t.exitT, t: t.t }));
  console.log(`\n== ${sym} n ${b.length}\nnormal alone                      ${stat(norm)}`);
  // how far trades run before the normal exit
  const mfe = b.map((t, i) => { const R = Math.abs(t.entry - t.stop0); let m = 0; for (let k = start[i]; k < h.length && h[k].t < t.exitT; k++) m = Math.max(m, t.dir * ((t.dir > 0 ? h[k].h : h[k].l) - t.entry) / R); return m; });
  if (sym === "BTCUSDT") console.log("reached before the normal exit: " + [0.5, 1, 1.5, 2, 3, 4, 6].map((q) => `${q}R ${(mfe.filter((m) => m >= q).length / b.length * 100).toFixed(0)}%`).join(" · "));
  for (const tp of [1, 1.5, 2, 3, 4, 6]) {
    const S = 0.5 * tp, G = 0.75; let paths = { "rev win, normal loss": 0, "rev win, normal win": 0, "rev loss, normal win": 0, "rev loss, normal loss": 0 };
    const rev = [], both = [], bothTp = [], normTp = [];
    b.forEach((t, i) => {
      const R = Math.abs(t.entry - t.stop0), d = t.dir, good = t.entry - d * G * R, stop = t.entry + d * S * R; let px = null, x = null;
      for (let k = start[i]; k < h.length; k++) {
        const q = h[k];
        if (d > 0 ? q.h >= stop : q.l <= stop) { px = d > 0 ? Math.max(q.o, stop) : Math.min(q.o, stop); x = q.t; break; }
        if (d > 0 ? q.l <= good : q.h >= good) { px = good; x = q.t; break; }
      }
      if (px == null) { px = h.at(-1).c; x = h.at(-1).t; }
      const rr = -d * (px - t.entry) / R - cost(t.entry, px, (x - t.t) / 3600 + 1, R);
      // normal with a fixed take profit at tp
      const target = t.entry + d * tp * R; let nr = t.r, nx = t.exitT;
      for (let k = start[i]; k < h.length && h[k].t < t.exitT; k++) if (d > 0 ? h[k].h >= target : h[k].l <= target) { nr = tp - cost(t.entry, target, (h[k].t - t.t) / 3600 + 1, R); nx = h[k].t; break; }
      const y = (r, x) => ({ r, x, t: t.t });
      rev.push(y(rr, x)); both.push(y(rr + t.r, Math.max(x, t.exitT))); normTp.push(y(nr, nx)); bothTp.push(y(rr + nr, Math.max(x, nx)));
      paths[`rev ${rr > 0 ? "win" : "loss"}, normal ${t.r > 0 ? "win" : "loss"}`]++;
    });
    const need = (S / (S + G) * 100).toFixed(0);
    console.log(`TP ${tp}R (rev +0.75/-${S}, need ${need}%)`);
    console.log(`  reverse alone                   ${stat(rev)}\n  BOTH, normal trails             ${stat(both)}\n  normal alone, fixed TP          ${stat(normTp)}\n  BOTH, normal fixed TP           ${stat(bothTp)}`);
    if (sym === "BTCUSDT") { console.log("  paths " + JSON.stringify(paths)); console.log("  both(trail) by year " + [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026].map((q) => `${q}:${mean(both.filter((z) => z.t >= T(q) && z.t < T(q + 1)).map((z) => z.r)).toFixed(2)}`).join(" ")); }
    for (const [k, v] of [["reverse alone", rev], ["both trail", both], ["normal fixed TP", normTp], ["both fixed TP", bothTp]]) (pool[`TP ${tp}R ${k}`] ||= []).push(...v);
  }
  (pool["normal alone"] ||= []).push(...norm);
}
console.log("\n== SIX COINS"); for (const [k, v] of Object.entries(pool)) console.log(k.padEnd(24), v.length, stat(v));
