// Daily Market Grade: daily data job (GitHub Actions).
// Fetches every input with its dates (Binance candles, funding, open interest, Fear & Greed, DefiLlama stablecoins,
// Yahoo macro, CoinMetrics MVRV, Farside ETF flows) plus grade/manual.json, then scores each day with the same
// engine as the app and writes:
//   docs/grade-inputs.json  – today's server inputs the app reads (macro, ETF, MVRV, events, Fed pricing)
//   docs/grade-history.json – one entry per day (score, letter, parts); rebuilt for the last BACKFILL days (default 120)
// Inputs that have no history (hand-entered ones, open interest older than Binance keeps) score half points on past days.
// Run: node grade/collect.mjs        DRY=1 prints without writing · BACKFILL=365 rebuilds a longer history
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const G = require("./grade-core.js");

const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", "Accept": "*/*", "Accept-Language": "en-US,en;q=0.9" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const DAY = 86400;
const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
const BACKFILL = +(process.env.BACKFILL || 120);

async function getJSON(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url.slice(0, 90)}`);
  return r.json();
}
async function tryStep(name, fn) { try { return await fn(); } catch (e) { log(`  ${name}: ${e.message}`); return null; } }

// ---------- sources (each returns dated rows, oldest first) ----------
async function binanceKlines(interval) {
  const urls = [`https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=${interval}&limit=1000`,
                `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${interval}&limit=1000`];
  for (const u of urls) {
    const j = await tryStep(`binance ${interval}`, () => getJSON(u));
    if (Array.isArray(j)) return j.filter((x) => x[6] < Date.now()).map((x) => ({ t: Math.floor(x[0] / 1000), h: +x[2], c: +x[4] }));
  }
  return [];
}
async function funding() {
  const b = await tryStep("binance funding", () => getJSON("https://fapi.binance.com/fapi/v1/fundingRate?symbol=BTCUSDT&limit=1000"));
  if (Array.isArray(b) && b.length) return { src: "Binance", rows: b.map((x) => ({ t: Math.floor(x.fundingTime / 1000), fundingRate: +x.fundingRate })) };
  const out = []; let after = "";
  for (let p = 0; p < 12; p++) {
    const j = await tryStep("okx funding", () => getJSON(`https://www.okx.com/api/v5/public/funding-rate-history?instId=BTC-USDT-SWAP&limit=100${after ? "&after=" + after : ""}`));
    if (!j || !j.data || !j.data.length) break;
    out.push(...j.data); after = j.data[j.data.length - 1].fundingTime;
    await sleep(300);
  }
  return { src: "OKX", rows: out.reverse().map((x) => ({ t: Math.floor(+x.fundingTime / 1000), fundingRate: +x.fundingRate })) };
}
async function openInterest() {
  const b = await tryStep("binance OI", () => getJSON("https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=1d&limit=30"));
  if (Array.isArray(b) && b.length) return { src: "Binance", rows: b.map((x) => ({ t: Math.floor(x.timestamp / 1000), oi: +x.sumOpenInterest })) };
  const j = await tryStep("okx OI", () => getJSON("https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume?ccy=BTC&period=1D"));
  return { src: "OKX", rows: j && j.data ? j.data.map((x) => ({ t: Math.floor(+x[0] / 1000), oi: +x[1] })).reverse() : [] };
}
async function fearGreed() {
  const j = await tryStep("fear & greed", () => getJSON("https://api.alternative.me/fng/?limit=0"));
  return j && j.data ? j.data.map((x) => ({ t: +x.timestamp, v: +x.value })).reverse() : [];
}
async function stablecoins() {
  const j = await tryStep("defillama", () => getJSON("https://stablecoins.llama.fi/stablecoincharts/all"));
  return Array.isArray(j) ? j.map((x) => ({ t: +x.date, v: +((x.totalCirculatingUSD || x.totalCirculating || {}).peggedUSD) })).filter((x) => x.v > 0) : [];
}
let YH = null;
async function yAuth() {
  if (YH) return YH;
  try {
    const c = await fetch("https://fc.yahoo.com", { headers: UA, redirect: "manual" });
    const cookie = (c.headers.get("set-cookie") || "").split(";")[0];
    const cr = await fetch("https://query2.finance.yahoo.com/v1/test/getcrumb", { headers: { ...UA, Cookie: cookie } });
    YH = { cookie, crumb: cr.ok ? await cr.text() : "" };
  } catch { YH = { cookie: "", crumb: "" }; }
  return YH;
}
async function yahoo(sym) {
  const A = await yAuth();
  for (let attempt = 0; attempt < 5; attempt++) {
    const host = attempt % 2 ? "query1" : "query2";
    try {
      const url = `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=2y${A.crumb ? "&crumb=" + encodeURIComponent(A.crumb) : ""}`;
      const r = await fetch(url, { headers: { ...UA, ...(A.cookie ? { Cookie: A.cookie } : {}) } });
      if (r.status === 429) { await sleep(4000 * (attempt + 1)); continue; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const res = (await r.json()).chart.result[0], q = res.indicators.quote[0];
      await sleep(800);
      return res.timestamp.map((t, i) => ({ t, c: q.close[i] })).filter((x) => x.c != null);
    } catch (e) { log(`  yahoo ${sym}: ${e.message}`); await sleep(2000); }
  }
  return [];
}
async function mvrvSeries() {
  const j = await tryStep("coinmetrics", () => getJSON("https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=CapMVRVCur&frequency=1d&page_size=1000&paging_from=end"));
  return j && j.data ? j.data.filter((x) => x.CapMVRVCur).map((x) => ({ t: Date.parse(x.time) / 1000, v: +x.CapMVRVCur })).sort((a, b) => a.t - b.t) : [];
}
function parseFarside(html) {
  const rows = [];
  const strip = (s) => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/,/g, "").trim();
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const cells = (tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map(strip);
    if (cells.length < 3 || !/^\d{1,2} [A-Z][a-z]{2} \d{4}$/.test(cells[0])) continue;
    const last = cells[cells.length - 1];
    const m = last.match(/^(\()?(-)?([\d.]+)\)?$/);
    if (!m) continue;
    const v = parseFloat(m[3]) * (m[1] || m[2] ? -1 : 1);
    rows.push({ t: Date.parse(cells[0] + " UTC") / 1000, musd: v });
  }
  return rows.sort((a, b) => a.t - b.t);
}
// SoSoValue (free API key in the SOSO_API_KEY repository secret) first, Farside as fallback
async function sosoFlows() {
  const key = process.env.SOSO_API_KEY;
  if (!key) return [];
  // Cloudflare in front of the API can refuse browser-looking requests, so try plain API-client headers first
  let j = null;
  for (const hdr of [{}, { "User-Agent": "curl/8.5.0" }, UA]) {
    j = await tryStep("sosovalue", async () => {
      const r = await fetch("https://api.sosovalue.xyz/openapi/v2/etf/historicalInflowChart", {
        method: "POST", headers: { ...hdr, "Accept": "application/json", "Content-Type": "application/json", "x-soso-api-key": key }, body: JSON.stringify({ type: "us-btc-spot" }) });
      if (!r.ok) throw new Error(`HTTP ${r.status} (UA ${hdr["User-Agent"] ? hdr["User-Agent"].slice(0, 12) : "default"}) — ${(await r.text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 160)}`);
      return r.json();
    });
    if (j) break;
  }
  const list = j && (Array.isArray(j.data) ? j.data : j.data && (j.data.list || j.data.data)) || [];
  if (j && !list.length) log("  sosovalue: answered but no rows —", JSON.stringify(j).slice(0, 200));
  return list.map((x) => ({ t: Date.parse(String(x.date).slice(0, 10) + "T00:00:00Z") / 1000, musd: +(x.totalNetInflow ?? x.total_net_inflow ?? x.netInflow) / 1e6 }))
    .filter((x) => Number.isFinite(x.t) && Number.isFinite(x.musd)).sort((a, b) => a.t - b.t);
}
// grade/etf-flows.json is saved by tools/etf-sync on the owner's PC (GitHub's servers are blocked by Cloudflare)
function pcFlows() {
  try {
    const j = JSON.parse(fs.readFileSync(new URL("./etf-flows.json", import.meta.url)));
    const rows = (j.rows || []).map((x) => ({ t: Date.parse(x.date + "T00:00:00Z") / 1000, musd: +x.netInflowUSD / 1e6 })).filter((x) => Number.isFinite(x.t) && Number.isFinite(x.musd)).sort((a, b) => a.t - b.t);
    if (rows.length) { rows.src = `${j.source || "PC sync"} (PC sync)`; log(`  ETF flows: grade/etf-flows.json, ${rows.length} days to ${j.latest}`); }
    return rows;
  } catch (e) { if (e.code !== "ENOENT") log("  etf-flows.json:", e.message); return []; }
}
async function etfFlows() {
  const soso = await sosoFlows();
  if (soso.length) { log(`  ETF flows: SoSoValue, ${soso.length} days`); soso.src = "SoSoValue"; return soso; }
  const pc = pcFlows();
  if (pc.length) return pc;
  const html = await tryStep("farside", async () => { const r = await fetch("https://farside.co.uk/bitcoin-etf-flow-all-data/", { headers: UA }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); });
  const rows = html ? parseFarside(html) : [];
  if (html && !rows.length) log("  farside: page loaded but no rows parsed");
  rows.src = "Farside";
  return rows;
}

// ---------- as-of helpers ----------
const upTo = (rows, t) => { let lo = 0, hi = rows.length; while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m].t <= t) lo = m + 1; else hi = m; } return lo; };   // count of rows with time <= t
const at = (rows, t) => { const n = upTo(rows, t); return n ? rows[n - 1] : null; };
const ago = (rows, t, days) => at(rows, t - days * DAY);

function inputsFor(R, i, manual, isToday) {
  const end = R.daily[i].t + DAY - 1;                       // end of that daily candle
  const daily = R.daily.slice(0, i + 1);
  const weekly = R.weekly.slice(0, upTo(R.weekly, end - 7 * DAY + 1));   // weeks fully closed by then
  const I = G.fromCandles(daily, weekly);

  const f = R.funding.rows.slice(0, upTo(R.funding.rows, end));
  const fz = G.fundingZ(f); if (fz) { I.fundingZ = fz.z; I.fundingDaily = fz.daily; }
  const oiNow = at(R.oi.rows, end), oiThen = ago(R.oi.rows, end, 7);
  if (oiNow && oiThen && end - oiNow.t < 2 * DAY && oiNow.t - oiThen.t >= 6 * DAY) I.oiChg7d = (oiNow.oi / oiThen.oi - 1) * 100;
  const fg = at(R.fng, end), fg7 = ago(R.fng, end, 7);
  if (fg && end - fg.t < 2 * DAY) { I.fng = fg.v; if (fg7) I.fng7 = fg7.v; }
  const s = at(R.stable, end), s30 = ago(R.stable, end, 30);
  if (s && s30 && end - s.t < 3 * DAY) I.stable30d = (s.v / s30.v - 1) * 100;

  const yv = (rows) => { const n = upTo(rows, end); return rows.slice(0, n).map((x) => x.c); };
  const dx = yv(R.dxy); if (dx.length > 50) { I.dxy = dx[dx.length - 1]; I.dxyMa50 = G.sma(dx, 50); }
  const tn = yv(R.tnx), tn14 = ago(R.tnx, end, 14);
  if (tn.length && tn14) { I.us10y = tn[tn.length - 1]; I.us10yChg14 = (I.us10y - tn14.c) * 100; }   // percent → basis points
  const qq = yv(R.qqq); if (qq.length > 50) { I.qqq = qq[qq.length - 1]; I.qqqMa50 = G.sma(qq, 50); }
  const vx = yv(R.vix); if (vx.length) I.vix = vx[vx.length - 1];

  const mv = at(R.mvrv, end); if (mv && end - mv.t < 4 * DAY) I.mvrv = mv.v;
  const e = R.etf.slice(0, upTo(R.etf, end)).slice(-5);
  if (e.length === 5 && end - e[4].t < 5 * DAY) { I.etf5d = e.reduce((a, x) => a + x.musd, 0) * 1e6; I.etf5dAsOf = day(e[4].t); }

  // hand-entered values count only for today (they have no history)
  if (isToday) {
    if (I.etf5d === undefined && manual.etf5d !== null) { I.etf5d = manual.etf5d; I.etf5dAsOf = manual.etf5dAsOf; }
    if (I.mvrv === undefined && manual.mvrv !== null) I.mvrv = manual.mvrv;
  }
  I.events = manual.events || [];
  return { I, now: new Date(end * 1000) };
}

async function main() {
  const manual = JSON.parse(fs.readFileSync(new URL("./manual.json", import.meta.url)));
  log("fetching…");
  const [daily, weekly, fund, oi, fng, stable, mvrv, etf] = await Promise.all([
    binanceKlines("1d"), binanceKlines("1w"), funding(), openInterest(), fearGreed(), stablecoins(), mvrvSeries(), etfFlows()]);
  const dxy = await yahoo("DX-Y.NYB"), tnx = await yahoo("^TNX"), qqq = await yahoo("QQQ"), vix = await yahoo("^VIX");
  const R = { daily, weekly, funding: fund, oi, fng, stable, mvrv, etf, dxy, tnx, qqq, vix };
  log(`rows: daily ${daily.length} · weekly ${weekly.length} · funding ${fund.rows.length} (${fund.src}) · OI ${oi.rows.length} (${oi.src}) · F&G ${fng.length} · stablecoins ${stable.length} · MVRV ${mvrv.length} · ETF days ${etf.length} · DXY ${dxy.length} · 10Y ${tnx.length} · QQQ ${qqq.length} · VIX ${vix.length}`);
  if (daily.length < 250) throw new Error("not enough daily candles");

  const n = daily.length;
  const hist = [];
  let today = null;
  for (let i = Math.max(250, n - BACKFILL); i < n; i++) {
    const { I, now } = inputsFor(R, i, manual, i === n - 1);
    const r = G.score(I, { now });
    hist.push({ date: r.date, score: r.score, exact: +r.exact.toFixed(2), raw: +r.raw.toFixed(2), letter: r.letter, bottom: r.bottom,
      ...(r.brake ? { brake: r.brake.why } : {}), price: Math.round(I.price), unknown: r.unknown,
      parts: Object.fromEntries(r.all.map((p) => [p.key, Math.round(p.score)])) });
    if (i === n - 1) today = { I, r };
  }
  const { I, r } = today;
  log(`grade ${r.date}: ${r.score} (${r.letter}, ${r.label})${r.brake ? ` · CRASH BRAKE (${r.brake.why}, raw ${r.raw.toFixed(1)})` : ""} · bottom score ${r.bottom} · unknown inputs ${r.unknown}`);
  for (const p of r.all) log(`  ${p.name.padEnd(26)} ${String(Math.round(p.score)).padStart(3)} × ${p.weight}% ${p.group === "bottom" ? "(bottom)" : ""} = ${p.weighted.toFixed(2)}${p.unknown ? `  (${p.unknown} unknown)` : ""}`);

  // server inputs for the app: only what the browser cannot fetch itself
  const S = { updated: new Date().toISOString(), date: r.date, sources: {
    dxy: dxy.length ? "Yahoo DX-Y.NYB" : null, us10y: tnx.length ? "Yahoo ^TNX" : null, qqq: qqq.length ? "Yahoo QQQ" : null, vix: vix.length ? "Yahoo ^VIX" : null,
    mvrv: I.mvrv === undefined ? null : mvrv.length ? "CoinMetrics" : "manual", etf5d: I.etf5d === undefined ? null : etf.length ? etf.src : "manual" } };
  for (const k of G.SERVER_KEYS) if (I[k] !== undefined) S[k] = I[k];

  if (process.env.DRY) { log(JSON.stringify(S, null, 1)); log(hist.slice(-10)); return; }
  const histPath = new URL("../docs/grade-history.json", import.meta.url);
  let old = [];
  try { old = JSON.parse(fs.readFileSync(histPath)); } catch {}
  const keep = old.filter((h) => !hist.some((x) => x.date === h.date));
  const all = keep.concat(hist).sort((a, b) => a.date.localeCompare(b.date)).slice(-1000);
  fs.writeFileSync(new URL("../docs/grade-inputs.json", import.meta.url), JSON.stringify(S, null, 1) + "\n");
  fs.writeFileSync(histPath, "[\n" + all.map((h) => JSON.stringify(h)).join(",\n") + "\n]\n");
  log(`wrote docs/grade-inputs.json and docs/grade-history.json (${all.length} days)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
