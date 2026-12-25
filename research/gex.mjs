// can the live screen read Deribit options from a browser (free, no key), and what do gamma levels look like?
import { chromium } from "playwright"; import { resolve } from "node:path";
const b = await chromium.launch({ channel: "chrome" }), p = await b.newPage(); await p.goto("https://addiserp.github.io/signal-dashboard/bg.html").catch(() => p.goto("file://" + resolve("docs/bg.html")));
console.log("origin", await p.evaluate(() => location.origin));
for (const cur of ["BTC", "ETH", "SOL", "ZEC"]) console.log("GEX", cur, await p.evaluate(async (cur) => {
  try {
    const t0 = performance.now(), q = await fetch(`https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${cur}&kind=option`), txt = await q.text(), j = JSON.parse(txt); if (!j.result || !j.result.length) return "none: " + txt.slice(0, 120);
    const M = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 }, now = Date.now();
    const O = j.result.map((x) => { const [, e, k, t] = x.instrument_name.split("-"), m = /^(\d+)([A-Z]{3})(\d\d)$/.exec(e); return { K: +k, call: t === "C", T: (Date.UTC(2000 + +m[3], M[m[2]], +m[1], 8) - now) / 31536e6, iv: x.mark_iv / 100, oi: x.open_interest, S: x.underlying_price }; }).filter((x) => x.T > 0 && x.iv > 0 && x.oi > 0);
    const spot = (await (await fetch(`https://www.deribit.com/api/v2/public/get_index_price?index_name=${cur.toLowerCase()}_usd`)).json()).result.index_price;
    const g = (x, S) => { const s = x.iv * Math.sqrt(x.T), d = (Math.log(S / x.K) + x.iv * x.iv * x.T / 2) / s; return Math.exp(-d * d / 2) / Math.sqrt(2 * Math.PI) / (S * s) * x.oi * S * S * 0.01; }, net = (S) => O.reduce((a, x) => a + (x.call ? 1 : -1) * g(x, S), 0);
    const C = {}, P = {}; for (const x of O) (x.call ? C : P)[x.K] = ((x.call ? C : P)[x.K] || 0) + g(x, spot); const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} (${(v / 1e6).toFixed(1)}M)`).join(", ");
    const flips = []; let last = net(spot * .7); for (let f = .7; f <= 1.3; f += .002) { const v = net(spot * f); if (v * last < 0) flips.push(Math.round(spot * f)); last = v; }
    return `spot ${spot} options ${O.length} size ${(txt.length / 1024).toFixed(0)} KB in ${Math.round(performance.now() - t0)} ms | net ${(net(spot) / 1e6).toFixed(1)} M$ per 1% | calls ${top(C)} | puts ${top(P)} | flip ${flips.join(", ") || "none"}`;
  } catch (e) { return "ERROR " + e.message; }
}, cur));
await b.close();
