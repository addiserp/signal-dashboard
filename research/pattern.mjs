// Win / loss patterns of the Normal and the Reverse signal, last 2 years: streaks, what the market looked like before each entry, scheduled news,
// and switch rules chosen on year 1 and checked on year 2 and on 8 other coins. Everything uses only what was known at the entry.
import { createRequire } from "node:module";
const F = createRequire(import.meta.url)("./dfilters16.js"), now = Math.floor(Date.now() / 14400e3) * 14400, YR = 365 * 86400, C = { feePct: 0.05, fundingPct: 0.01 }, START = now - 2 * YR, MID = now - YR;
async function klines(sym, interval, startMs) { const out = []; let end = Date.now(); for (let g = 0; g < 60; g++) { const p = await (await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=1000&endTime=${end}`)).json(); if (!p.length) break; out.unshift(...p); if (p[0][0] <= startMs || p.length < 1000) break; end = p[0][0] - 1; } return out.filter((k) => k[0] >= startMs).map((k) => ({ t: k[0] / 1000, o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })); }

const MAIN = ["BTCUSDT", "ETHUSDT", "ZECUSDT"], OTHER = ["SOLUSDT", "BNBUSDT", "XRPUSDT", "LINKUSDT", "NEARUSDT", "DOGEUSDT", "ADAUSDT", "PAXGUSDT"];
const U = (d, h) => Date.parse(`${d}T${h}:00Z`) / 1000;
const CPI = "2025-01-15 2025-02-12 2025-03-12 2025-04-10 2025-05-13 2025-06-11 2025-07-15 2025-08-12 2025-09-11 2025-10-24 2025-12-18 2026-01-13 2026-02-13 2026-03-11 2026-04-10 2026-05-12 2026-06-10 2026-07-14 2026-08-12 2026-09-11 2026-10-14 2026-11-10 2026-12-10".split(" ").map((d) => U(d, "13:00"));
const JOBS = "2025-01-10 2025-02-07 2025-03-07 2025-04-04 2025-05-02 2025-06-06 2025-07-03 2025-08-01 2025-09-05 2025-11-20 2025-12-16 2026-01-09 2026-02-11 2026-03-06 2026-04-03 2026-05-08 2026-06-05 2026-07-02 2026-08-07 2026-09-04 2026-10-02 2026-11-06 2026-12-04".split(" ").map((d) => U(d, "13:00"));
const FED = "2025-01-29 2025-03-19 2025-05-07 2025-06-18 2025-07-30 2025-09-17 2025-10-29 2025-12-10 2026-01-28 2026-03-18 2026-04-29 2026-06-17 2026-07-29 2026-09-16 2026-10-28 2026-12-09".split(" ").map((d) => U(d, "18:30"));
const NEWS = [...CPI, ...JOBS, ...FED];
let FNG = new Map(); try { const j = await (await fetch("https://api.alternative.me/fng/?limit=800")).json(); FNG = new Map(j.data.map((x) => [Math.floor(+x.timestamp / 86400), +x.value])); } catch (e) { console.log("no fear & greed", e.message); }
console.log("fear & greed days", FNG.size, "news", NEWS.length);
const rank = (a, k, n) => { let m = 0, q = 0; for (let i = Math.max(0, k - n); i < k; i++) { if (!isFinite(a[i])) continue; q++; if (a[i] < a[k]) m++; } return q ? m / q * 100 : NaN; };
const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
let btc = null; const T = [];
for (const sym of [...MAIN, ...OTHER]) {
  const c = (await klines(sym, "4h", Date.now() - 900 * 86400e3)).filter((x) => x.t + 14400 <= now), d = (await klines(sym, "1d", Date.now() - 1300 * 86400e3)).filter((x) => x.t + 86400 <= now);
  const X = F.context({ "4h": c, "1d": d }, "4h"), gold = sym === "PAXGUSDT"; if (sym === "BTCUSDT") btc = { X, at: new Map(c.map((x, i) => [x.t, i])) };
  const normal = F.runDonchian(X, { ...C, sides: sym === "ZECUSDT" || gold ? "long" : "both", startT: START }, gold ? 42 | 128 : 42 | 64).map((t) => ({ ...t, r: t.dir < 0 ? t.r / 2 : t.r, bd: t.dir }));
  const plain = F.runDonchian(X, { ...C, sides: "both", startT: START }, 0), reverse = F.reverse(X, plain, { ...C, close: "trail", stopPct: 3 }).map((t) => ({ ...t, bd: -t.dir }));
  const at = new Map(c.map((x, i) => [x.t, i])), atrP = c.map((x, i) => X.atr[i] / x.c), dcl = d.map((x) => x.c);
  const feat = (t) => {
    const k = at.get(t.t) - 1, x = c[k], b = t.bd; let di = d.length - 1; while (di > 0 && d[di].t + 86400 > x.t + 14400) di--;
    const av = mean(X.vol.slice(k - 20, k)); let path = 0; for (let i = k - 41; i <= k - 1; i++) path += Math.abs(c[i].c - c[i - 1].c);
    const bk = btc.at.get(x.t), B = btc.X, f = FNG.get(Math.floor((x.t + 14400) / 86400));
    return { "RSI 4H, toward the break": b > 0 ? X.rsi[k] : 100 - X.rsi[k], "volume of the break candle ÷ average": X.vol[k] / av, "volume last 6 candles ÷ last 60": mean(X.vol.slice(k - 5, k + 1)) / mean(X.vol.slice(k - 59, k + 1)), "ADX trend strength": X.adx[k], "straightness of the last 40 candles": Math.abs(c[k - 1].c - c[k - 41].c) / path,
      "volatility rank (ATR, 60 days)": rank(atrP, k, 360), "squeeze: Bollinger width rank": rank(X.bbW, k, 180), "break candle size ÷ ATR": Math.abs(x.c - x.o) / X.atr[k], "distance from EMA50 in ATR, toward the break": b * (x.c - X.e50[k]) / X.atr[k],
      "break with the 50-day average (%)": b * (d[di].c / X.dS50[di] - 1) * 100, "7-day move toward the break (%)": b * (x.c / c[k - 42].c - 1) * 100, "Bitcoin RSI 4H, toward the break": b > 0 ? B.rsi[bk] : 100 - B.rsi[bk], "Bitcoin ADX": B.adx[bk], "fear & greed (0 fear, 100 greed)": f == null ? NaN : f, "greed toward the break": f == null ? NaN : b > 0 ? f : 100 - f, "break up (1) or down (0)": b > 0 ? 1 : 0,
      "news in the next 24 h (Fed, CPI, jobs)": NEWS.some((n) => n > x.t + 14400 && n <= x.t + 14400 + 86400) ? 1 : 0, "news in the last 24 h": NEWS.some((n) => n <= x.t + 14400 && n > x.t + 14400 - 86400) ? 1 : 0, "weekend": [0, 6].includes(new Date((x.t + 14400) * 1000).getUTCDay()) ? 1 : 0, "US hours (12-20 UTC close)": [16, 20].includes(new Date((x.t + 14400) * 1000).getUTCHours()) ? 1 : 0 };
  };
  for (const [s, L] of [["N", normal], ["R", reverse]]) for (const t of L) T.push({ sym, s, t: t.t, exitT: t.exitT, r: t.r, win: t.r > 0, main: MAIN.includes(sym), f: feat(t) });
}
// results known at an entry: the last closed trades of both signals on that coin
for (const x of T) for (const s of ["N", "R"]) { const z = T.filter((q) => q.sym === x.sym && q.s === s && q.exitT < x.t).sort((a, b) => a.exitT - b.exitT).slice(-3); x["p" + s] = z.map((q) => q.win); }
const wr = (a) => a.length ? (100 * a.filter((x) => x.win).length / a.length).toFixed(0) + "%" : "-", av = (a) => a.length ? (mean(a.map((x) => x.r)) >= 0 ? "+" : "") + mean(a.map((x) => x.r)).toFixed(2) : "-", sh = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const G = (s, main) => T.filter((x) => x.s === s && x.main === main), NM = { N: "Normal", R: "Reverse" };
console.log("\n== A. STREAKS");
for (const main of [true, false]) for (const s of ["N", "R"]) {
  const A = G(s, main), seqs = [...new Set(A.map((x) => x.sym))].map((y) => A.filter((x) => x.sym === y).sort((a, b) => a.t - b.t).map((x) => x.win)), flips = (Q) => Q.reduce((n, q) => n + q.slice(1).filter((w, i) => w !== q[i]).length, 0), long = (Q, v) => Math.max(...Q.map((q) => { let m = 0, r = 0; for (const w of q) { r = w === v ? r + 1 : 0; m = Math.max(m, r); } return m; }));
  const f0 = flips(seqs), sim = Array.from({ length: 4000 }, () => seqs.map(sh)), fs = sim.map(flips), ll = sim.map((q) => long(q, false));
  console.log("STREAK", main ? "3 coins" : "8 others", NM[s], `n ${A.length} win ${wr(A)} | flips ${f0}, by luck ${mean(fs).toFixed(0)} (p fewer ${(fs.filter((x) => x <= f0).length / 4000).toFixed(3)}) | longest losing run ${long(seqs, false)}, by luck ${mean(ll).toFixed(1)}`);
  const own = "p" + s, oth = s === "N" ? "pR" : "pN", last = (x, k, v, n) => x[k].length >= n && x[k].slice(-n).every((w) => w === v);
  console.log("  after own: " + [["win", true, 1], ["2 wins", true, 2], ["loss", false, 1], ["2 losses", false, 2], ["3 losses", false, 3]].map(([l, v, n]) => { const z = A.filter((x) => last(x, own, v, n)); return `${l}: ${wr(z)} ${av(z)}R (${z.length})`; }).join(" · "));
  console.log("  after the other signal: " + [["win", true, 1], ["2 wins", true, 2], ["loss", false, 1], ["2 losses", false, 2], ["3 losses", false, 3]].map(([l, v, n]) => { const z = A.filter((x) => last(x, oth, v, n)); return `${l}: ${wr(z)} ${av(z)}R (${z.length})`; }).join(" · "));
}
console.log("\n== B. WHAT THE MARKET LOOKED LIKE BEFORE THE ENTRY  (low third | middle | high third: win %, avg R)");
const ranks = (v) => { const o = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), r = []; for (let i = 0; i < o.length;) { let j = i; while (j < o.length && o[j][0] === o[i][0]) j++; for (let k = i; k < j; k++) r[o[k][1]] = (i + j - 1) / 2; i = j; } return r; };
const cor = (a, b) => { const x = mean(a), y = mean(b); let s = 0, p = 0, q = 0; a.forEach((v, i) => { s += (v - x) * (b[i] - y); p += (v - x) ** 2; q += (b[i] - y) ** 2; }); return p && q ? s / Math.sqrt(p * q) : 0; };
const KEYS = Object.keys(T[0].f), sp = (A, k) => { A = A.filter((x) => isFinite(x.f[k])); return A.length < 15 ? NaN : cor(ranks(A.map((x) => x.f[k])), ranks(A.map((x) => x.r))); };
for (const s of ["N", "R"]) { const out = [];
  for (const k of KEYS) {
    const A = G(s, true).filter((x) => isFinite(x.f[k])), a = ranks(A.map((x) => x.f[k])), b = ranks(A.map((x) => x.r)), c0 = cor(a, b); let m = 0; for (let i = 0; i < 3000; i++) if (Math.abs(cor(a, sh(b))) >= Math.abs(c0)) m++;
    const O = G(s, false), v = A.map((x) => x.f[k]).sort((x, y) => x - y), bin = new Set(v).size <= 2, q1 = bin ? 0.5 : v[Math.floor(v.length / 3)], q2 = bin ? 0.5 : v[Math.floor(2 * v.length / 3)], P = bin ? [A.filter((x) => x.f[k] < .5), A.filter((x) => x.f[k] >= .5)] : [A.filter((x) => x.f[k] < q1), A.filter((x) => x.f[k] >= q1 && x.f[k] < q2), A.filter((x) => x.f[k] >= q2)];
    const y1 = sp(A.filter((x) => x.t < MID), k), y2 = sp(A.filter((x) => x.t >= MID), k), o = sp(O, k), lost = sp(A.filter((x) => x["p" + s].slice(-1)[0] === false), k);
    out.push({ k, p: (m + 1) / 3001, hold: Math.sign(y1) === Math.sign(y2) && Math.sign(y2) === Math.sign(o), txt: `${k.padEnd(46)} cut ${bin ? "no/yes" : q1.toFixed(2) + "/" + q2.toFixed(2)} | ${P.map((z) => `${wr(z)} ${av(z)} (${z.length})`).join(" | ")} | corr ${c0.toFixed(2)} p ${((m + 1) / 3001).toFixed(3)} | y1 ${y1.toFixed(2)} y2 ${y2.toFixed(2)} others ${o.toFixed(2)} | after a loss ${lost.toFixed(2)}` });
  }
  out.sort((a, b) => a.p - b.p).forEach((x, i) => console.log("FEAT", NM[s], x.hold ? "SAME SIGN x3" : "            ", x.p < 0.1 * (i + 1) / out.length ? "*BH" : "   ", x.txt)); }
console.log("\n== C. SWITCH RULES  (1% risk, Normal sells half size)");
const stat = (L) => { let e = 1, p = 1, dd = 0; for (const x of [...L].sort((a, b) => a.exitT - b.exitT)) { e *= 1 + x.r / 100; p = Math.max(p, e); dd = Math.max(dd, 1 - e / p); } return { a: (e - 1) * 100, dd: dd * 100, n: L.length, m: mean(L.map((x) => x.r)) }; }, fm = (z) => `${z.a >= 0 ? "+" : ""}${z.a.toFixed(0)}% dd ${z.dd.toFixed(0)}% n ${z.n}`;
const run = (rule, main) => { const out = []; for (const y of main ? MAIN : OTHER) { const st = { mode: "R", since: 0 }; for (const x of T.filter((q) => q.sym === y).sort((a, b) => a.t - b.t || (a.s < b.s ? -1 : 1))) if (rule(x, st, T)) out.push(x); } return out; };
const two = (rsi) => (x, st) => {      // the user's rule: 2 losses in a row of the signal that is on (closed since the last switch) -> the other one
  const z = T.filter((q) => q.sym === x.sym && q.s === st.mode && q.t >= st.since && q.exitT < x.t).sort((a, b) => a.exitT - b.exitT).slice(-2);
  if (z.length === 2 && z.every((q) => !q.win)) { const v = x.f["RSI 4H, toward the break"], ok = !rsi || (st.mode === "R" ? v >= 60 : v < 60); if (ok) { st.mode = st.mode === "R" ? "N" : "R"; st.since = x.t; } }
  return x.s === st.mode; };
const last2 = (x, k, v) => x[k].length >= 2 && x[k].slice(-2).every((w) => w === v);
const RULES = { "Normal always": (x) => x.s === "N", "Reverse always": (x) => x.s === "R", "both always": () => true, "switch after 2 losses of the signal that is on": two(false), "same + RSI 60": two(true),
  "Normal always + Reverse only after 2 Normal losses": (x) => x.s === "N" || last2(x, "pN", false), "Normal always + Reverse only after 2 Reverse wins": (x) => x.s === "N" || last2(x, "pR", true), "Normal only after 2 Reverse losses": (x) => x.s === "N" && last2(x, "pR", false), "Normal, skipped after 2 own losses": (x) => x.s === "N" && !last2(x, "pN", false) };
const show = (name, rule) => { const A = run(rule, true), O = run(rule, false); console.log("RULE", name.padEnd(52), "| year 1", fm(stat(A.filter((x) => x.t < MID))), "| year 2", fm(stat(A.filter((x) => x.t >= MID))), "| 2 years", fm(stat(A)), "| 8 others", fm(stat(O))); return A; };
for (const k in RULES) show(k, RULES[k]);
const cand = []; for (const k of KEYS) { const v = T.filter((x) => x.main && x.t < MID && isFinite(x.f[k])).map((x) => x.f[k]).sort((a, b) => a - b), bin = new Set(v).size <= 2; for (const q of bin ? [0] : [.33, .5, .67]) { const cut = bin ? .5 : v[Math.floor(v.length * q)]; for (const up of [true, false]) {
  cand.push([`Normal if ${k} ${up ? ">=" : "<"} ${cut.toFixed(2)}, else Reverse`, (x) => { const hi = x.f[k] >= cut; return x.s === (hi === up ? "N" : "R"); }]); cand.push([`Normal always + Reverse if ${k} ${up ? ">=" : "<"} ${cut.toFixed(2)}`, (x) => x.s === "N" || (x.f[k] >= cut) === up]); cand.push([`Normal only if ${k} ${up ? ">=" : "<"} ${cut.toFixed(2)}`, (x) => x.s === "N" && (x.f[k] >= cut) === up]); } } }
const y1 = cand.map(([n, r]) => { const A = run(r, true); return { n, r, a: stat(A.filter((x) => x.t < MID)), b: stat(A.filter((x) => x.t >= MID)), o: stat(run(r, false)) }; }).sort((p, q) => q.a.a / Math.max(5, q.a.dd) - p.a.a / Math.max(5, p.a.dd)), base = stat(run(RULES["Normal always"], true).filter((x) => x.t >= MID)), baseO = stat(run(RULES["Normal always"], false));
console.log(`${y1.length} rules tried on year 1. Normal always in year 2: ${fm(base)}. The 12 best of year 1 (profit against drop):`); for (const x of y1.slice(0, 12)) show(x.n, x.r);
console.log(`of the 50 best of year 1, ${y1.slice(0, 50).filter((x) => x.b.a > base.a).length} beat Normal always in year 2, ${y1.slice(0, 50).filter((x) => x.b.a > base.a && x.b.dd <= base.dd).length} with no bigger drop, ${y1.slice(0, 50).filter((x) => x.b.a > base.a && x.o.a > baseO.a).length} also beat it on the 8 others`);
const all = y1.filter((x) => x.b.a > base.a && x.b.dd <= base.dd + 1 && x.o.a > baseO.a && x.o.dd <= baseO.dd + 1 && x.a.a > stat(run(RULES["Normal always"], true).filter((z) => z.t < MID)).a); console.log("better than Normal always in year 1, year 2 and on the 8 others:", all.length); for (const x of all.slice(0, 12)) show(x.n, x.r);
const big = G("N", true).sort((a, b) => b.r - a.r); console.log("NORMAL profit from the 5 best trades:", big.slice(0, 5).map((x) => `${x.sym} ${new Date(x.t * 1000).toISOString().slice(0, 10)} +${x.r.toFixed(1)}R`).join(", "), "| total", big.reduce((a, x) => a + x.r, 0).toFixed(0) + "R", "without them", big.slice(5).reduce((a, x) => a + x.r, 0).toFixed(0) + "R");
