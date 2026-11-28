// 1) dry run of the Telegram alert job (prints the messages, sends nothing)
// 2) the new live rule (Donchian breakout + TL + Vol + Osc + 50-day side) on BTC/ETH/ZEC, 2018 → now, for the "tested" texts
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
console.log(execSync("node alerts/run.mjs", { env: { ...process.env, DRY_RUN: "1", MODE: "test", STATE_FILE: "/tmp/alert-state.json" } }).toString());
const F = require("./dfilters16.js");
async function klines(sym, interval, startMs) {
  const out = []; let end = Date.now();
  for (let g = 0; g < 200; g++) {
    const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=1000&endTime=${end}`); const page = await r.json();
    if (!page.length) break;
    out.unshift(...page.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })));
    if (page[0][0] <= startMs || page.length < 1000) break; end = page[0][0] - 1;
  }
  const seen = new Set(); return out.filter((x) => !seen.has(x.t) && seen.add(x.t) && x.t * 1000 >= startMs);
}
const now = Date.now() / 1000;
for (const sym of ["BTCUSDT", "ETHUSDT", "ZECUSDT"]) {
  const c = (await klines(sym, "4h", Date.UTC(2017, 8, 1))).filter((x) => x.t + 14400 <= now), d = (await klines(sym, "1d", Date.UTC(2017, 0, 1))).filter((x) => x.t + 86400 <= now);
  const X = F.context({ "4h": c, "1d": d }, "4h");
  const tr = F.runDonchian(X, { sides: "both", feePct: 0.05, fundingPct: 0.01, startT: Date.UTC(2018, 0, 1) / 1000 }, 2 | 8 | 32 | 64);
  const L = F.summarize(tr.filter((t) => t.dir > 0), 1), S = F.summarize(tr.filter((t) => t.dir < 0), 1), A = F.summarize(tr, 1);
  console.log(`${sym}: all ${A.n} tr ${A.avgR.toFixed(2)}R DD(1%) ${A.dd.toFixed(1)}% · buys ${L.n} ${L.avgR.toFixed(2)}R · sells ${S.n} ${S.avgR.toFixed(2)}R · from ${new Date(c[0].t * 1000).toISOString().slice(0, 10)}`);
}
