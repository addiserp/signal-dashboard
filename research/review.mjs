// Project review, Dec 2026. Live rule = Donchian breakout + Trend lines + Volume + Oscillators + 50-day side, 4H.
// 1 forward results since 28 Nov 2026 · 2 confidence interval of the average · 3 slippage · 4 exits (trail vs fixed targets, idea from
// day-trader-skill) · 5 walk-forward (pick the best combination on past years only) · 6 several coins at once + risk caps
// 7 replay of the next 100 trades · 8 does the 1,000-candle live window give the same signals as the full history?
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const F = require("./dfilters16.js");
const B = Object.fromEntries(F.KEYS.map((k, b) => [k, 1 << b]));
const NEED = B.rays | B.volume | B.osc | B.above50, FAKE = !!process.env.FAKE;
const T = (y, m = 0, d = 1) => Date.UTC(y, m, d) / 1000, now = Date.now() / 1000;
async function klines(sym, interval, startMs) {
  if (FAKE) return fake(sym, interval);
  const out = []; let end = Date.now();
  for (let g = 0; g < 200; g++) {
    const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=1000&endTime=${end}`);
    const page = await r.json(); if (!page.length) break;
    out.unshift(...page.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })));
    if (page[0][0] <= startMs || page.length < 1000) break; end = page[0][0] - 1;
  }
  const seen = new Set(); return out.filter((x) => !seen.has(x.t) && seen.add(x.t) && x.t * 1000 >= startMs);
}
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function fake(sym, interval) {
  const r = rng(sym.charCodeAt(0)), g = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()), h4 = [];
  let p = 100, t = T(2017, 8); while (t + 14400 < now) { const o = p; let h = p, l = p; for (let j = 0; j < 12; j++) { p *= Math.exp(0.005 * g()); h = Math.max(h, p); l = Math.min(l, p); } h4.push({ t, o, h, l, c: p, v: 100 * Math.exp(g() / 2) }); t += 14400; }
  if (interval === "4h") return h4;
  const d = []; for (let i = 0; i + 6 <= h4.length; i += 6) { const q = h4.slice(i, i + 6); d.push({ t: q[0].t, o: q[0].o, h: Math.max(...q.map((x) => x.h)), l: Math.min(...q.map((x) => x.l)), c: q[5].c, v: 1 }); } return d;
}
const s2 = (x) => (x >= 0 ? "+" : "") + x.toFixed(2);
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const COINS = [["BTCUSDT", "both"], ["ETHUSDT", "both"], ["ZECUSDT", "long"]], D = {};
for (const [sym] of [...COINS, ["SOLUSDT"], ["BNBUSDT"], ["XRPUSDT"]]) {
  const c = (await klines(sym, "4h", Date.UTC(2017, 7, 1))).filter((x) => x.t + 14400 <= now), d = (await klines(sym, "1d", Date.UTC(2017, 0, 1))).filter((x) => x.t + 86400 <= now);
  D[sym] = { c, d, X: F.context({ "4h": c, "1d": d }, "4h") };
}
const run = (sym, sides, need = NEED, o = {}) => F.runDonchian(D[sym].X, { sides, feePct: 0.05, fundingPct: 0.01, startT: T(2018), ...o }, need);
const base = {}; for (const [s, sd] of COINS) base[s] = run(s, sd);

console.log("== 1 FORWARD since 2026-11-28 (after fees)");
for (const [s] of COINS) for (const t of base[s].filter((t) => t.t >= T(2026, 10, 28))) console.log(`${s} ${t.dir > 0 ? "BUY " : "SELL"} ${new Date(t.t * 1e3).toISOString().slice(0, 13)} entry ${t.entry} exit ${t.exit} ${t.how} ${s2(t.r)}R`);

console.log("== 2 CONFIDENCE (bootstrap by trade, 20,000 draws)");
const r0 = rng(19);
function ci(rs) { const m = []; for (let i = 0; i < 20000; i++) { let q = 0; for (let j = 0; j < rs.length; j++) q += rs[Math.floor(r0() * rs.length)]; m.push(q / rs.length); } m.sort((a, b) => a - b); return [m[500], m[19500], m.filter((x) => x <= 0).length / 20000]; }
for (const [s, sd] of COINS) for (const dir of sd === "both" ? [1, -1] : [1]) for (const [lab, a, b] of [["2018-now", T(2018), 9e9], ["2022-now", T(2022), 9e9]]) {
  const rs = base[s].filter((t) => t.dir === dir && t.t >= a && t.t < b).map((t) => t.r); if (rs.length < 10) continue; const q = ci(rs);
  const srt = [...rs].sort((x, y) => y - x), tot = rs.reduce((x, y) => x + y, 0), top5 = srt.slice(0, 5).reduce((x, y) => x + y, 0);
  console.log(`${s} ${dir > 0 ? "buys " : "sells"} ${lab} n ${rs.length} avg ${s2(mean(rs))}R 95% [${s2(q[0])}, ${s2(q[1])}] P(avg<=0) ${(q[2] * 100).toFixed(1)}% win ${(100 * rs.filter((x) => x > 0).length / rs.length).toFixed(0)}% total ${tot.toFixed(0)}R, best 5 trades ${top5.toFixed(0)}R`);
}

console.log("== 3 COSTS (fee per side)");
for (const fee of [0.05, 0.1, 0.15, 0.2]) console.log(`${fee}%/side: ` + COINS.map(([s, sd]) => `${s} ${s2(mean(run(s, sd, NEED, { feePct: fee }).map((t) => t.r)))}R`).join(" · "));

console.log("== 4 EXITS, same signals");
function simExit(sym, sides, ex) {
  const { X, c } = D[sym], out = []; let pos = null, pend = null;
  const shut = (k, legs) => { const h = (k - pos.k0 + 1) * 4; let r = 0; for (const [w, p] of legs) r += w * (pos.dir * (p - pos.e) - 0.0005 * (pos.e + p) - 0.0001 * h / 8 * pos.e) / pos.risk; out.push({ t: c[pos.k0].t, dir: pos.dir, r }); pos = null; };
  for (let k = 1; k < c.length; k++) {
    const x = c[k];
    if (pend && !pos) { if (pend.dir > 0 ? x.o > pend.stop : x.o < pend.stop) pos = { dir: pend.dir, e: x.o, stop: pend.stop, risk: Math.abs(x.o - pend.stop), k0: k, half: null }; pend = null; }
    if (pos) {
      const hs = pos.dir > 0 ? x.l <= pos.stop : x.h >= pos.stop, sp = pos.dir > 0 ? Math.min(x.o, pos.stop) : Math.max(x.o, pos.stop);
      if (hs) shut(k, pos.half ? [[0.5, pos.half], [0.5, sp]] : [[1, sp]]);
      else if (ex.tp || ex.half) { const tp = pos.e + pos.dir * (ex.tp || ex.half) * pos.risk, hit = pos.dir > 0 ? x.h >= tp : x.l <= tp; if (hit) { if (ex.tp) shut(k, [[1, tp]]); else if (!pos.half) pos.half = tp; } }
      if (pos && ex.time && k - pos.k0 >= ex.time) shut(k, [[1, x.c]]);
    }
    if (k < 210 || x.t < T(2018)) continue;
    if (pos) { if (!ex.noTrail) pos.stop = pos.dir > 0 ? Math.max(pos.stop, X.lo10[k]) : Math.min(pos.stop, X.hi10[k]); continue; }
    for (const dir of sides === "both" ? [1, -1] : [1]) { if (dir > 0 ? !(x.c > X.hi20[k]) : !(x.c < X.lo20[k])) continue; const ck = F.checks(X, k, dir); if ((F.KEYS.reduce((m, q, b) => ck[q] ? m | 1 << b : m, 0) & NEED) !== NEED) continue; pend = { dir, stop: x.c - dir * 2 * X.atr[k] }; break; }
  }
  return out;
}
for (const [lab, ex] of [["trail only (live)", {}], ["target 1R", { tp: 1, noTrail: true }], ["target 2R", { tp: 2, noTrail: true }], ["target 3R", { tp: 3, noTrail: true }], ["trail + target 3R", { tp: 3 }], ["trail + target 5R", { tp: 5 }], ["half off at 1R, trail rest", { half: 1 }], ["half off at 2R, trail rest", { half: 2 }], ["trail + out after 5 days", { time: 30 }]]) {
  const all = [], cells = COINS.map(([s, sd]) => { const t = simExit(s, sd, ex); all.push(...t.map((x) => ({ ...x, exitT: x.t }))); return `${s} ${s2(mean(t.map((x) => x.r)))}R win ${(100 * t.filter((x) => x.r > 0).length / t.length).toFixed(0)}%`; });
  const z = F.summarize(all, 1); console.log(`${lab.padEnd(28)} ${cells.join(" · ")} | all ${z.n} ${s2(z.avgR)}R total ${z.totalR.toFixed(0)}R DD ${z.dd.toFixed(0)}%`);
}

console.log("== 5 WALK-FORWARD: each year trade the combination (<=3 filters, 60+ trades) that was best on BTC+ETH before that year");
{
  const bits = (m) => { let b = 0; while (m) { b += m & 1; m >>>= 1; } return b; }, cand = [];
  for (let m = 1; m < 1 << F.KEYS.length; m++) if (bits(m) <= 3) cand.push(m);
  const tr = cand.map((m) => ["BTCUSDT", "ETHUSDT"].flatMap((s) => run(s, "both", m).map((t) => [t.t, t.exitT, t.r])));
  const wf = [], fx = [], pl = [], inS = []; const nm = (m) => F.KEYS.filter((k, b) => m & 1 << b).join("+");
  const fixed = ["BTCUSDT", "ETHUSDT"].flatMap((s) => run(s, "both").map((t) => [t.t, t.exitT, t.r])), plain = ["BTCUSDT", "ETHUSDT"].flatMap((s) => run(s, "both", 0).map((t) => [t.t, t.exitT, t.r]));
  for (let y = 2021; y <= 2026; y++) {
    let best = -9, bi = 0; tr.forEach((a, i) => { const p = a.filter((t) => t[1] < T(y)).map((t) => t[2]); if (p.length >= 60) { const v = mean(p); if (v > best) { best = v; bi = i; } } });
    const yr = (a) => a.filter((t) => t[0] >= T(y) && t[0] < T(y + 1)).map((t) => t[2]), o = yr(tr[bi]); wf.push(...o); fx.push(...yr(fixed)); pl.push(...yr(plain)); inS.push(best);
    console.log(`${y}: chose ${nm(cand[bi])} (past ${s2(best)}R) → that year ${s2(mean(o))}R/${o.length} · live rule ${s2(mean(yr(fixed)))}R/${yr(fixed).length} · plain Donchian ${s2(mean(yr(plain)))}R`);
  }
  console.log(`2021-26 total: walk-forward ${s2(mean(wf))}R/${wf.length} (promised ${s2(mean(inS))}R) · live rule ${s2(mean(fx))}R/${fx.length} · plain ${s2(mean(pl))}R/${pl.length}`);
}

console.log("== 6 COINS TOGETHER, 1% risk each, equity marked at exit");
{
  const evs = COINS.flatMap(([s]) => base[s].map((t) => ({ ...t, s }))).filter((t) => t.t >= T(2019)).sort((a, b) => a.t - b.t);
  let over = 0, same = 0; for (const t of evs) { const o = evs.filter((u) => u !== t && u.t <= t.t && u.exitT > t.t); if (o.length) over++; if (o.some((u) => u.dir === t.dir)) same++; }
  console.log(`${evs.length} trades; another coin already open at entry: ${(100 * over / evs.length).toFixed(0)}%, in the same direction: ${(100 * same / evs.length).toFixed(0)}%`);
  const ov = []; for (const t of evs) for (const u of evs) if (u.s !== t.s && u.dir === t.dir && u.t >= t.t && u.t < t.exitT) ov.push([t.r, u.r]);
  console.log(`overlapping same-direction pairs ${ov.length}: both lost ${(100 * ov.filter((p) => p[0] <= 0 && p[1] <= 0).length / ov.length).toFixed(0)}%, both won ${(100 * ov.filter((p) => p[0] > 0 && p[1] > 0).length / ov.length).toFixed(0)}%`);
  const book = (rule) => {
    let eq = 1, peak = 1, dd = 0, n = 0, sum = 0; const open = [], done = []; const settle = (t) => { open.sort((a, b) => a.exitT - b.exitT); while (open.length && open[0].exitT <= t) { const u = open.shift(); eq += u.stake * u.r; peak = Math.max(peak, eq); dd = Math.max(dd, 1 - eq / peak); done.push(u); } };
    for (const t of evs) { settle(t.t); const w = rule(t, open, done, eq); if (!w) continue; open.push({ ...t, stake: eq * 0.01 * w }); n++; sum += w * t.r; } settle(9e15);
    return `${n} trades, account ${(100 * (eq - 1)).toFixed(0)}%, max DD ${(100 * dd).toFixed(1)}%, return/DD ${((eq - 1) / dd).toFixed(0)}, ${(sum).toFixed(0)}R`;
  };
  console.log("no limit:                     " + book(() => 1));
  console.log("max 1 open trade:             " + book((t, o) => o.length < 1 ? 1 : 0));
  console.log("max 2 same direction:         " + book((t, o) => o.filter((u) => u.dir === t.dir).length < 2 ? 1 : 0));
  console.log("2nd/3rd same direction half:  " + book((t, o) => o.some((u) => u.dir === t.dir) ? 0.5 : 1));
  console.log("sells half size:              " + book((t) => t.dir < 0 ? 0.5 : 1));
  console.log("pause 5 days after 4 losses:  " + book((t, o, d) => { const l = d.slice(-4); return l.length === 4 && l.every((u) => u.r <= 0) && t.t - l[3].exitT < 5 * 86400 ? 0 : 1; }));
  console.log("half size while DD > 10%:     " + (() => { let pk = 1; return book((t, o, d, eq) => { pk = Math.max(pk, eq); return eq < 0.9 * pk ? 0.5 : 1; }); })());
}

console.log("== 7 REPLAY: next 100 trades drawn from 2022-now trades of the three coins, 10,000 times, seed 19");
{
  const pool = COINS.flatMap(([s]) => base[s]).filter((t) => t.t >= T(2022)).map((t) => t.r), r = rng(19), dd = { 1: [], 2: [], 4: [] }, st = [], fin = { 1: [], 2: [], 4: [] };
  for (let i = 0; i < 10000; i++) { const q = Array.from({ length: 100 }, () => pool[Math.floor(r() * pool.length)]); let run = 0, mx = 0; for (const x of q) { run = x <= 0 ? run + 1 : 0; mx = Math.max(mx, run); } st.push(mx);
    for (const k of [1, 2, 4]) { let e = 1, p = 1, d = 0; for (const x of q) { e *= 1 + k / 100 * x; p = Math.max(p, e); d = Math.max(d, 1 - e / p); } dd[k].push(d); fin[k].push(e - 1); } }
  const pc = (a, f) => [...a].sort((x, y) => x - y)[Math.floor(f * (a.length - 1))];
  console.log(`pool ${pool.length} trades avg ${s2(mean(pool))}R win ${(100 * pool.filter((x) => x > 0).length / pool.length).toFixed(0)}%; longest losing streak: median ${pc(st, .5)}, 1-in-20 ${pc(st, .95)}`);
  for (const k of [1, 2, 4]) console.log(`${k}% risk: drawdown median ${(100 * pc(dd[k], .5)).toFixed(0)}%, 1-in-20 ${(100 * pc(dd[k], .95)).toFixed(0)}% · result median ${(100 * pc(fin[k], .5)).toFixed(0)}%, ends below start ${(100 * fin[k].filter((x) => x < 0).length / 10000).toFixed(0)}%`);
}

console.log("== 8 LIVE WINDOW (999 candles / 499 daily) vs FULL HISTORY, signals of the last 6 candles, sampled every 6 candles over 2 years");
for (const [s, sd] of COINS) {
  const { c, d, X } = D[s], sma = []; let q = 0; d.forEach((x, i) => { q += x.c; if (i >= 50) q -= d[i - 50].c; sma.push(i >= 49 ? q / 50 : null); });
  const side = (t) => { let lo = 0, hi = d.length; while (lo < hi) { const m = lo + hi >> 1; if (d[m].t + 86400 <= t) lo = m + 1; else hi = m; } return lo && sma[lo - 1] != null ? Math.sign(d[lo - 1].c - sma[lo - 1]) || -1 : 0; };
  const N3 = B.rays | B.volume | B.osc, al = (cc) => (k, dir) => side(cc[k].t + 14400) === dir;
  const full = new Set(F.replayDonchian(X, { need: N3, sides: sd, allow: al(c) }).events.filter((e) => e.type === "signal").map((e) => e.t + "|" + e.dir));
  let a = 0, miss = 0, extra = 0; const step = 6;
  for (let e = c.length - 4380; e <= c.length; e += step) {
    const w = c.slice(e - 999, e), end = w[w.length - 1].t + 14400, dw = d.filter((x) => x.t + 86400 <= end).slice(-499), from = w[w.length - step].t;
    const got = new Set(F.replayDonchian(F.context({ "4h": w, "1d": dw }, "4h"), { need: N3, sides: sd, allow: al(w) }).events.filter((v) => v.type === "signal" && v.t >= from).map((v) => v.t + "|" + v.dir));
    const want = [...full].filter((k) => { const t = +k.split("|")[0]; return t >= from && t < end; }); for (const k of want) got.has(k) ? a++ : miss++; for (const k of got) if (!full.has(k)) extra++;
  }
  console.log(`${s}: same ${a}, missed by the live window ${miss}, extra in the live window ${extra}`);
}
