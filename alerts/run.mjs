// Addis 4H — 4H alerts to Telegram.
// Three signals, one master switch (docs/strategy.json, changed by the "Master switch" workflow or tools/switch.mjs):
//   reverse — the opposite side of every 20-candle breakout, stop loss 3% from the entry, close at the breakout trade's trailing stop
//   normal  — the rule described below
//   second  — "Second entry": a 20-candle breakout (Oscillators + Ichimoku agree) must first lose its 2×ATR stop; when a 1H candle closes back
//             past the breakout's entry, enter in the breakout's direction; stop at the end of the dip, then the 10-candle low / high of 4H
// Each period in that file says which signal was on from when. A trade belongs to the signal that was on when it was entered; it is followed
// to its end even after a switch. Both paper records are kept apart.
// System "filters" (default) with "entry": "donchian" (rule of 28 Nov 2026): BUY when a closed 4H candle is above the 20-candle high
// (Donchian breakout) while Trend lines + Volume + Oscillators agree and the daily close is above its 50-day average; SELL (symbols
// with sides "both") is the mirror below the 20-candle low and the 50-day average. ⭐ A+ when the 1D Structure agrees too.
// Stop 2×ATR, trailed to the 10-candle low/high. ("entry": "filters" = the older rule: enter when the filters start to agree.)
// System "donchian": the older Donchian breakout (set "system": "donchian" in config.json).
// Runs on GitHub Actions (every 15 min when triggered by cron-job.org; GitHub's own schedule is often
// hours late). For each enabled symbol it downloads recent 4H candles, replays the Donchian system
// (same rules as the app's backtest) and sends a Telegram message for every signal, stop move or
// stop-out since the previous run — so a late run catches up instead of silently skipping events.
//
// Environment: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (GitHub secrets)
//              TELEGRAM_CHAT_ID can hold several ids separated by commas: one per person or group
//              MODE = "auto" (default) | "test" (send current status now) | "summary"
//              STATE_FILE (default .alert-state/state.json) — remembers what was already sent
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const D = require("./donchian-core.js");

const cfg = { ...JSON.parse(readFileSync(join(here, "config.json"), "utf8")), ...JSON.parse(process.env.CONFIG_PATCH || "{}") };      // CONFIG_PATCH: tests only
const F = require("./dfilters.js");
const SYSTEM = cfg.system || "filters";
const bits = (names) => (names || []).reduce((m, n) => { const b = F.KEYS.indexOf(n); if (b < 0) throw new Error(`unknown filter "${n}" in config.json (use ${F.KEYS.join(", ")})`); return m | (1 << b); }, 0);
const NEED = bits(cfg.filters || ["rays", "volume", "osc"]), PLUS = bits(cfg.aplus || ["structure"]);
const NEED_NAMES = F.KEYS.filter((k, b) => NEED & (1 << b)).map((k) => F.FILTERS[k].name);
const PERIODS = (cfg.periods || JSON.parse(readFileSync(join(here, "..", "docs", "strategy.json"), "utf8")).periods).map((p) => ({ rule: p.rule, since: Math.floor(Date.parse(p.since) / 1000) })).sort((a, b) => a.since - b.since);
const NOW_ON = PERIODS[PERIODS.length - 1], RULE = NOW_ON.rule, REV = RULE === "reverse", SEC = RULE === "second", STOP_PCT = 3, RULES = ["normal", "reverse", "second"];
if (!PERIODS.every((p) => RULES.includes(p.rule) && p.since > 0)) throw new Error("docs/strategy.json: each period needs rule normal, reverse or second, and a date");
const mine = (rule, t) => { let on = null; for (const p of PERIODS) if (p.since <= t) on = p.rule; return on === rule; };      // was this signal on at time t?
const SHORT = { normal: "Normal", reverse: "Reverse", second: "Second entry" }, NAME = { second: "addis-4H Second entry", reverse: "addis-4H Reverse", normal: SYSTEM === "filters" ? "addis-4H Signals" : "4H Donchian" }, SYS_NAME = NAME[RULE];
const ENTRY = cfg.entry || "donchian";          // "donchian": breakout + filters · "filters": filters start agreeing
const MODE = (process.env.MODE || "auto").toLowerCase();
// trim spaces / line breaks that sneak in when pasting secrets
const TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const CHAT = (process.env.TELEGRAM_CHAT_ID || "").trim();
const CHATS = [...new Set(CHAT.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
const mask = (id) => id.replace(/\d(?=\d{3})/g, "•");
const failedChats = new Map();   // chat id -> reason (reported once at the end)
const DRY = process.env.DRY_RUN === "1";
const STATE_FILE = process.env.STATE_FILE || join(process.cwd(), ".alert-state", "state.json");
const TF_SEC = 4 * 3600;
const COST = { feePct: cfg.feePct == null ? 0.05 : cfg.feePct, fundingPct: cfg.fundingPct == null ? 0.01 : cfg.fundingPct };
const now = Math.floor(Date.now() / 1000);
// sells run at half size (they test weaker than buys, and it cut the worst drawdown from 14.6% to 10.7% on BTC + ETH + ZEC)
const OLD_SELL = cfg.sellSize == null ? 0.5 : cfg.sellSize, SELL_SIZE = RULE === "normal" ? OLD_SELL : 1;      // the other two were tested with equal sizes
const SELL_SIZE_SINCE = Date.parse((cfg.sellSizeSince || "2026-12-22") + "T12:00:00Z") / 1000;
const MAX_RISK = cfg.maxTotalRiskPct == null ? 2 : cfg.maxTotalRiskPct;      // total open risk above this gets a warning (0 = off)
const sizeOf = (dir, rule = RULE) => dir < 0 && rule === "normal" ? OLD_SELL : 1;

// ---------- data ----------
const UA = { "User-Agent": "Mozilla/5.0 (Addis 4H alerts)" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WAITS = (process.env.RETRY_WAITS || "2000,5000,10000").split(",").map(Number);   // pauses between tries when the network drops
async function getJSON(url) {
  for (let i = 0; ; i++) {
    let err, again = true;
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
      if (r.ok) return await r.json();
      err = new Error(`HTTP ${r.status} from ${new URL(url).host}`);
      again = r.status >= 500 || r.status === 429;             // 4xx (blocked, wrong symbol) won't get better by waiting
    } catch (e) { err = e; }
    if (!again || i >= WAITS.length) throw err;
    await sleep(WAITS[i]);
  }
}
function closedOnly(c) { return c.filter((x) => x.t + TF_SEC <= now); }
function openCandle(c) { const x = c[c.length - 1]; return x && x.t + TF_SEC > now ? x : null; }

async function binance(kind, symbol) {
  const urls = kind === "binance-futures"
    ? [`https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=4h&limit=1500`]
    : [`https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=4h&limit=1000`,
       `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=4h&limit=1000`];
  let err;
  for (const u of urls) {
    try {
      const j = await getJSON(u);
      if (!Array.isArray(j)) throw new Error(j && j.msg ? j.msg : "bad data");
      const all = j.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
      if (SYSTEM === "filters") {
        const du = u.replace("interval=4h", "interval=1d").replace(/limit=\d+/, "limit=500");
        const dj = await getJSON(du);
        const day = dj.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })).filter((x) => x.t + 86400 <= now);
        return { closed: closedOnly(all), live: openCandle(all), daily: day };
      }
      return { closed: closedOnly(all), live: openCandle(all) };
    } catch (e) { err = e; }
  }
  throw err;
}

// Yahoo Finance hourly candles grouped into 4H UTC candles (fallback when Binance blocks the server)
async function yahoo(symbol) {
  const j = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1h&range=120d`);
  const r = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r || !r.timestamp) throw new Error("no Yahoo data");
  const q = r.indicators.quote[0];
  const out = [], day = [];
  const group = (arr, sec, ts, o, h, l, c, v) => {
    const b = Math.floor(ts / sec) * sec, L = arr[arr.length - 1];
    if (L && L.t === b) { L.h = Math.max(L.h, h); L.l = Math.min(L.l, l); L.c = c; L.v += v; }
    else arr.push({ t: b, o, h, l, c, v });
  };
  r.timestamp.forEach((ts, i) => {
    const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i], v = (q.volume && q.volume[i]) || 0;
    if ([o, h, l, c].some((x) => x == null)) return;
    group(out, TF_SEC, ts, o, h, l, c, v); group(day, 86400, ts, o, h, l, c, v);
  });
  return { closed: closedOnly(out), live: openCandle(out), daily: day.filter((x) => x.t + 86400 <= now) };
}

// 200-day average of a daily reference series (gold: Binance spot PAXGUSDT, reachable from GitHub's servers)
async function trend200(ref) {
  const j = await getJSON(`https://data-api.binance.vision/api/v3/klines?symbol=${ref}&interval=1d&limit=400`);
  if (!Array.isArray(j)) throw new Error("no daily data for " + ref);
  const d = j.map((k) => ({ t: Math.floor(k[0] / 1000), c: +k[4] })).filter((x) => x.t + 86400 <= now);
  const sma = []; let sum = 0;
  d.forEach((x, i) => { sum += x.c; if (i >= 200) sum -= d[i - 200].c; sma.push(i >= 199 ? sum / 200 : null); });
  // state known at time t: the last daily candle that had closed by then
  const at = (t) => { let a = -1; for (let i = d.length - 1; i >= 0; i--) if (d[i].t + 86400 <= t) { a = i; break; } return a >= 0 && sma[a] != null ? { above: d[a].c > sma[a], close: d[a].c, sma: sma[a] } : null; };
  return { at, ref };
}

// closed 1H candles (about 83 days) and the open one, for the Second entry signal
async function hourly(sym) {
  let why = "no Binance source";
  for (const s of sym.sources.filter((x) => /^binance/.test(x.type))) for (const base of s.type === "binance-futures" ? ["https://fapi.binance.com/fapi/v1/klines"] : ["https://data-api.binance.vision/api/v3/klines", "https://api.binance.com/api/v3/klines"]) try {
    let all = [], end = "";
    for (let g = 0; g < 2; g++) { const j = await getJSON(`${base}?symbol=${s.symbol}&interval=1h&limit=1000${end}`); if (!Array.isArray(j) || !j.length) throw new Error("no 1H candles"); all = j.concat(all); end = `&endTime=${j[0][0] - 1}`; if (j.length < 1000) break; }
    const c = all.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })), L = c[c.length - 1], done = c.filter((x) => x.t + 3600 <= now);
    if (done.length < 100 || now - done[done.length - 1].t > 3 * 3600) throw new Error("1H candles are old");
    return { closed: done, live: L.t + 3600 > now ? L : null };
  } catch (e) { why = e.message; }
  throw new Error("1H candles: " + why);
}
// N-day average of the symbol's own daily candles: the state known at time t (last daily candle closed by then)
function trendN(daily, n) {
  const d = daily || [], sma = []; let sum = 0;
  d.forEach((x, i) => { sum += x.c; if (i >= n) sum -= d[i - n].c; sma.push(i >= n - 1 ? sum / n : null); });
  const at = (t) => { let a = -1; for (let i = d.length - 1; i >= 0; i--) if (d[i].t + 86400 <= t) { a = i; break; } return a >= 0 && sma[a] != null ? { above: d[a].c > sma[a], close: d[a].c, sma: sma[a], len: n } : null; };
  return { at };
}

async function candles(sym) {
  const errors = [];
  for (const s of sym.sources) {
    try {
      const d = s.type === "yahoo" ? await yahoo(s.symbol) : await binance(s.type, s.symbol);
      if (d.closed.length < 240) throw new Error(`only ${d.closed.length} candles`);
      return { c: d.closed, live: d.live, daily: d.daily, source: `${s.type === "yahoo" ? "Yahoo" : "Binance"} ${s.symbol}` };
    } catch (e) { errors.push(`${s.type} ${s.symbol}: ${e.message}`); }
  }
  throw new Error(errors.join(" | "));
}

// ---------- formatting ----------
const fmt = (p) => {
  if (p == null || !isFinite(p)) return "—";
  const a = Math.abs(p);
  return p.toLocaleString("en-US", { minimumFractionDigits: a >= 1000 ? 0 : 2, maximumFractionDigits: a >= 1000 ? 0 : a >= 1 ? 2 : 5 });
};
const pct = (a, b) => ((a - b) / b * 100).toFixed(2) + "%";
const when = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const eat = (t) => new Date((t + 3 * 3600) * 1000).toISOString().slice(11, 16) + " EAT";
const R = (x) => (x >= 0 ? "+" : "") + x.toFixed(2) + "R";

function sizeLine(entry, stop, dir = 1) {
  if (!cfg.accountUSDT) return "";
  const lev = cfg.leverage || 1;
  const rp = +(cfg.riskPct * sizeOf(dir)).toFixed(3);
  const z = D.size({ account: cfg.accountUSDT, riskPct: rp, entry, stop, leverage: lev, dir });
  if (!z) return "";
  let line = `\nSize at ${rp}% risk of ${fmt(cfg.accountUSDT)} USDT: <b>${z.qty.toPrecision(3)}</b> units = ${fmt(z.notional)} USDT`;
  if (lev > 1) line += ` · margin ${fmt(z.margin)} USDT at ${lev}×`;
  if (z.liqBeforeStop) line += `\n⚠️ At ${lev}× you would be liquidated (≈${fmt(z.liq)}) before the stop — use lower leverage.`;
  else if (z.tooBig) line += `\n⚠️ The margin is more than your account — use more leverage or a smaller risk %.`;
  return line;
}

// ---------- paper-trading ledger (survives beyond the candle window) ----------
// docs/paper-ledger.json in the repo is the permanent, public copy (the Actions cache can be emptied by GitHub at any time)
const LEDGER_FILE = process.env.LEDGER_FILE || join(here, "..", "docs", "paper-ledger.json");
const REV_LEDGER = LEDGER_FILE.replace(/\.json$/, "") + "-reverse.json", SEC_LEDGER = REV_LEDGER.replace("-reverse", "-second");
function loadLedger(state) {
  state.ledger = state.ledger || {};
  if (state.goldSrc !== "PAXG") {        // 22 Dec 2026: gold moved from Yahoo GC=F to PAXG, the data it was backtested on
    for (const [k, x] of Object.entries(state.ledger)) if (/^Gold/.test(x.sym)) delete state.ledger[k];
    if (state.lastT) delete state.lastT["Gold (XAU)"];
    state.goldSrc = "PAXG";
  }
  for (const f of [LEDGER_FILE, REV_LEDGER, SEC_LEDGER]) try { for (const x of JSON.parse(readFileSync(f, "utf8")).trades) state.ledger[`${x.sym}|${x.sys}|${x.t}`] = x; } catch { /* first run */ }
}
const BOOKS = Object.fromEntries([["normal", SYSTEM, LEDGER_FILE], ["reverse", "reverse3", REV_LEDGER], ["second", "second1", SEC_LEDGER]].map(([rule, sys, file]) => { const p = PERIODS.find((x) => x.rule === rule); return [rule, { rule, sys, file, name: NAME[rule], since: p ? p.since : Infinity }]; }));
function saveLedger(state) {
  for (const B of Object.values(BOOKS)) {
    if (B.since === Infinity) continue;
    const trades = Object.values(state.ledger).filter((x) => x.sys === B.sys && mine(B.rule, x.t)).sort((a, b) => a.exitT - b.exitT || (a.sym < b.sym ? -1 : 1));
    const total = trades.reduce((a, x) => a + x.net, 0);
    const text = JSON.stringify({ system: B.name, since: new Date(B.since * 1000).toISOString().slice(0, 10), note: "Paper trades of the live rule, after fees and funding, in R (1R = the amount risked). Written by alerts/run.mjs when a trade closes; past trades are never changed.", closed: trades.length, wins: trades.filter((x) => x.net > 0).length, totalR: +total.toFixed(2), trades }, null, 1) + "\n";
    let old = ""; try { old = readFileSync(B.file, "utf8"); } catch { /* first run */ }
    if (text !== old) { writeFileSync(B.file, text); console.log(`paper record of ${B.name}: ${trades.length} closed trade(s), ${R(total)}`); }
  }
}
function recordPaper(state, sym, res) {
  const B = BOOKS[res.rule];
  for (const t of res.trades) {
    const id = `${sym.name}|${B.sys}|${t.t}`;
    if (!mine(B.rule, t.t) || state.ledger[id]) continue;
    state.ledger[id] = { sym: sym.name, sys: B.sys, dir: t.dir, t: t.t, exitT: t.exitT, entry: t.entry, stop0: t.stop0, exit: t.exit, net: D.netR(t, COST), size: B.rule !== "normal" || t.dir > 0 || t.t < SELL_SIZE_SINCE ? 1 : OLD_SELL };
  }
}
function paperOf(state, name, rule = RULE) {
  const B = BOOKS[rule];
  const trades = Object.values(state.ledger || {}).filter((x) => x.sym === name && (x.sys || "donchian") === B.sys && mine(rule, x.t));
  const total = trades.reduce((a, x) => a + x.net, 0), sized = trades.reduce((a, x) => a + x.net * (x.size == null ? 1 : x.size), 0);
  return { sized, n: trades.length, wins: trades.filter((x) => x.net > 0).length, total };
}
const dayText = (t) => new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const sinceText = (rule = RULE) => dayText(BOOKS[rule].since);

const ago = (t) => { const m = Math.max(0, Math.round((now - t) / 60)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}min` : `${m} min`; };
const LATE_SEC = 45 * 60;   // an alert more than 45 min after the candle close is marked late
const CHASE_R = 0.5;        // a late entry is OK only within 0.5R of the signal price

// what to do now with a signal that is reported late
function lateSignalAdvice(ev, res, livePrice) {
  const entryT = ev.t + TF_SEC;
  // the entry candle is still open: the trade is planned, not skipped
  const p = res.position && res.position.entryT === entryT ? res.position : res.pending && (res.pending.t === entryT || res.last.t === ev.t) ? { dir: ev.dir, stop: ev.stop, target: ev.target } : null;
  const done = res.trades.find((x) => x.t === entryT);
  if (done) return `\n⏹ <b>Already over:</b> this trade was ${done.how === "target" ? "closed" : "stopped out"} at ${fmt(done.exit)} (${R(done.r)}). Nothing to do.`;
  if (!p) return `\n⏹ <b>Skip:</b> the next candle opened beyond the stop, so the system didn't take this trade.`;
  const risk = Math.abs(ev.price - ev.stop);
  const px = livePrice != null ? livePrice : res.last.c;
  const moved = p.dir * (px - ev.price) / risk;
  const where = `Price now ${fmt(px)} (${moved >= 0 ? "+" : ""}${moved.toFixed(2)}R from the signal), current stop <b>${fmt(p.stop)}</b>.`;
  if (REV && p.target != null && (p.dir > 0 ? px >= p.target : px <= p.target)) return `\n🚫 <b>Don't enter:</b> price now ${fmt(px)} is already at the closing price ${fmt(p.target)}.`;
  if (moved > CHASE_R) return `\n🚫 <b>Don't chase:</b> ${where} Too far from the entry — wait for the next signal.`;
  if (p.dir > 0 ? px <= p.stop : px >= p.stop) return `\n🚫 <b>Don't enter:</b> ${where} Price is already at the stop.`;
  return `\n✅ <b>Still OK to enter:</b> ${where}`;
}

// ---------- open risk over all symbols ----------
// What each open trade would still lose if its stop is hit, in % of the account. A stop that already locks in profit counts as 0.
const book = new Map();       // symbol -> { dir, pct }
function bookOf(res, stopped) {
  if (stopped) return null;
  if (res.position) { const p = res.position; return { dir: p.dir, pct: Math.max(0, p.dir * (p.entry - p.stop) / Math.abs(p.entry - p.stop0)) * cfg.riskPct * sizeOf(p.dir, res.rule) }; }
  return res.pending ? { dir: res.pending.dir, pct: cfg.riskPct * sizeOf(res.pending.dir, res.rule) } : null;
}
const pc1 = (x) => (Math.round(x * 100) / 100).toString() + "%";
const bookText = (list) => list.map(([n, b]) => `${n.replace("USDT", "")} ${b.dir > 0 ? "long" : "short"} ${b.pct > 0.005 ? pc1(b.pct) : "0% (stop in profit)"}`).join(" · ");
function riskLines(sym, dir) {
  if (sym.watchOnly) return "";
  const mine = book.get(sym.name);
  let out = dir < 0 && SELL_SIZE !== 1 ? `\n⚖️ Size: <b>${SELL_SIZE === 0.5 ? "half" : `${SELL_SIZE}×`}</b> (${pc1(cfg.riskPct * SELL_SIZE)} risk instead of ${pc1(cfg.riskPct)}) — sells test weaker than buys.` : "";
  if (!mine || mine.dir !== dir) return out;               // the trade is already over
  const others = [...book].filter(([n]) => n !== sym.name), rest = others.reduce((a, [, b]) => a + b.pct, 0), total = rest + mine.pct;
  const same = others.filter(([, b]) => b.dir === dir && b.pct > 0.005).length;
  const list = others.length ? ` (already open: ${bookText(others)})` : "";
  if (MAX_RISK && total > MAX_RISK + 1e-9) out += `\n🚨 <b>Total risk ${pc1(total)} — over the ${pc1(MAX_RISK)} limit</b>${list}. ${MAX_RISK - rest > 0.05 ? `Risk at most ${pc1(MAX_RISK - rest)} on this one, or skip it.` : "Skip this one, or close another first."}`;
  else out += `\n🧮 Total open risk with this trade: <b>${pc1(total)}</b>${MAX_RISK ? ` of ${pc1(MAX_RISK)}` : ""}${list}`;
  if (same) out += `\n⚠️ ${same + 1} trades in the same direction: coins often move together, so they can all lose at once.`;
  return out;
}

// ---------- messages of the reverse strategy ----------
const T2 = cfg.test2y || {}, T2Y = `📊 <b>2-year test</b> of this signal (BTC, ETH and ZEC together, 1% risk per trade, after fees): ${T2[RULE] || "see the app"}`;
const LOSS = (dir) => `${STOP_PCT}% ${dir > 0 ? "below" : "above"} your entry price`;
const T1 = (sym) => (sym.tested2y || {})[RULE] ? ` ${sym.tested2y[RULE]}` : "", WATCH = (sym) => sym.watchOnly ? `👀 <b>Watch-only:</b> ${sym.watchOnly[RULE]}\n` : "";
const before = (rule) => rule === RULE ? "" : " (from before the switch)";
function revMessage(sym, ev, res, source, livePrice) {
  const tag = `<b>${sym.name} · ${NAME.reverse}</b>${before("reverse")}`, closeT = ev.t + TF_SEC, late = now - closeT > LATE_SEC, buy = ev.dir > 0;
  const lateHead = late ? `⏰ <b>Late alert</b> — the 4H candle closed at ${eat(closeT)}, ${ago(closeT)} ago.\n` : "";
  if (ev.type === "signal") return `${lateHead}${buy ? "🟢" : "🔻"} ${tag} — <b>${buy ? "BUY" : "SELL"} signal</b>
The 4H candle closed at <b>${fmt(ev.price)}</b>, ${buy ? "below the 20-candle low" : "above the 20-candle high"} (${fmt(ev.level)}). We take the other side.
${late ? `Planned entry: next candle open at ${eat(closeT)}` : `Enter: market order now (next candle opened ${eat(closeT)})`}
🛑 Stop loss: <b>${fmt(ev.stop)}</b> (${LOSS(ev.dir)}; it never moves)
🎯 Close the trade at: <b>${fmt(ev.target)}</b> (${pct(ev.target, ev.price)}). This price can move after each 4H candle; you get a message when it does.${sizeLine(ev.price, ev.stop, ev.dir)}${late ? lateSignalAdvice(ev, res, livePrice) : ""}${riskLines(sym, ev.dir)}
${WATCH(sym)}${T2Y}${T1(sym)}
<i>${source} · candle ${when(ev.t)}</i>`;
  if (ev.type === "target") {
    const p = res.position, win = p && p.entryT === ev.entryT ? p.dir * (ev.target - p.entry) > 0 : null;
    return `${lateHead}🎯 ${tag} — <b>move your closing price to ${fmt(ev.target)}</b> (was ${fmt(ev.from)})
Open ${buy ? "buy" : "sell"} from ${p ? fmt(p.entry) : "—"}, stop loss stays at ${p ? fmt(p.stop) : "—"}; price ${fmt(ev.price)}${p ? ` (${R(p.openR)})` : ""}.${win === false ? "\nThe closing price is now on the losing side of the entry: if it is reached, the trade ends with a smaller loss than the stop loss." : ""}
<i>${source}</i>`;
  }
  if (ev.type === "exit") {
    const tr = res.trades.find((x) => x.exitT === ev.t), net = tr ? D.netR(tr, COST) : ev.r, p = paperOf(state, sym.name, "reverse"), told = tr && state.sent[`${sym.name}|reverse|livestop|${tr.t}`];
    return `${told ? "" : lateHead}${told ? "📒" : ev.how === "stop" ? "🔴" : net > 0 ? "✅" : "⚪"} ${tag} — <b>${told ? "final result of the closed trade" : ev.how === "stop" ? `stop loss hit at ${fmt(ev.price)}` : `closing price reached at ${fmt(ev.price)}`}</b>
Trade closed: <b>${R(net)}</b> after fees and funding, entry ${fmt(ev.entry)}. ${!REV ? "Reverse is switched off, so it gives no new signals for now." : ev.how === "stop" ? "The next signal comes only after this breakout has ended." : "Waiting for the next signal."}
📒 Paper trades with Reverse since ${sinceText("reverse")}: ${p.n} trade${p.n === 1 ? "" : "s"}, ${p.wins} win${p.wins === 1 ? "" : "s"}, <b>${R(p.total)}</b>
<i>${source} · candle ${when(ev.t)}</i>`;
  }
  return null;
}
const isLive = (res) => res.position ? mine(res.rule, res.position.entryT) : !!res.pending && mine(res.rule, res.pending.t || res.last.t + TF_SEC);      // entered while this signal was on
const EARLY = " · started before the switch: not counted, don't enter late";
function revStatus(sym, res) {
  const p = res.position, px = fmt(res.last.c);
  if (p) return `• <b>${sym.name}</b>: in a ${p.dir > 0 ? "buy" : "sell"} since ${when(p.entryT)} — entry ${fmt(p.entry)}, stop loss <b>${fmt(p.stop)}</b>, close at <b>${fmt(p.target)}</b>, now ${px} (${R(p.openR)})${isLive(res) ? "" : EARLY}`;
  if (res.pending) return `• <b>${sym.name}</b>: ${res.pending.dir > 0 ? "BUY" : "SELL"} signal on the last candle — stop loss ${LOSS(res.pending.dir)}, close at ${fmt(res.pending.target)}${isLive(res) ? "" : EARLY}`;
  if (res.waits) return `• <b>${sym.name}</b>: no trade, price ${px}. The last breakout (${res.waits.dir > 0 ? "up" : "down"}) is still running; new signals start after price reaches <b>${fmt(res.waits.level)}</b>.`;
  return `• <b>${sym.name}</b>: no trade, price ${px}. SELL if a 4H candle closes above <b>${fmt(res.hi20)}</b> (${pct(res.hi20, res.last.c)} away), BUY if it closes below <b>${fmt(res.lo20)}</b> (${pct(res.lo20, res.last.c)}).`;
}
// ---------- messages of the Second entry signal (its stop moves and its end use the general ones below) ----------
function secondSignal(sym, ev, res, source, livePrice) {
  const t = ev.t + TF_SEC, late = now - t > LATE_SEC, buy = ev.dir > 0;
  return `${late ? `⏰ <b>Late alert</b> — the 1H candle closed at ${eat(t)}, ${ago(t)} ago.\n` : ""}${buy ? "🟢" : "🔻"} <b>${sym.name} · ${NAME.second}</b> — <b>${buy ? "BUY" : "SELL"} signal</b>
The ${buy ? "break up" : "break down"} first lost its stop loss. Now a 1H candle closed at <b>${fmt(ev.price)}</b>, back ${buy ? "above" : "below"} its entry (${fmt(ev.level)}).
${late ? `Planned entry: ${eat(t)}` : "Enter: market order now"}
🛑 Stop loss: <b>${fmt(ev.stop)}</b> (${pct(ev.stop, ev.price)}, the ${buy ? "lowest" : "highest"} price of the dip). Later it follows the 10-candle ${buy ? "low" : "high"}; you get a message when it moves.${sizeLine(ev.price, ev.stop, ev.dir)}${late ? lateSignalAdvice(ev, res, livePrice) : ""}${riskLines(sym, ev.dir)}
${WATCH(sym)}${T2Y}${T1(sym)}
<i>${source} · 1H close ${when(t)}</i>`;
}
function secondStatus(sym, res) {
  const p = res.position, px = fmt(res.last.c), q = res.setup, n = `• <b>${sym.name}</b>: `;
  if (p) return `${n}in a ${p.dir > 0 ? "buy" : "sell"} since ${when(p.entryT)} — entry ${fmt(p.entry)}, stop <b>${fmt(p.stop)}</b>, now ${px} (${R(p.openR)})${isLive(res) ? "" : EARLY}`;
  if (res.pending) return `${n}${res.pending.dir > 0 ? "BUY" : "SELL"} signal on the last 1H candle — stop loss ${fmt(res.pending.stop)}${isLive(res) ? "" : EARLY}`;
  if (q && q.step === 2) return `${n}no trade, price ${px}. 👀 The stop of the ${q.dir > 0 ? "break up" : "break down"} was taken. ${q.dir > 0 ? "BUY" : "SELL"} if a 1H candle closes ${q.dir > 0 ? "above" : "below"} <b>${fmt(q.level)}</b> (${pct(q.level, res.last.c)} away).`;
  if (q) return `${n}no trade, price ${px}. A ${q.dir > 0 ? "break up" : "break down"} is running. We wait to see if price takes its stop loss at <b>${fmt(q.level)}</b> (${pct(q.level, res.last.c)} away).`;
  return `${n}no trade, price ${px}. Waiting for a breakout: 4H close above <b>${fmt(res.hi20)}</b> or below <b>${fmt(res.lo20)}</b>.`;
}
function switchMessage(open) {
  const how = SEC ? `1️⃣ A 4H candle breaks the 20-candle high or low. We <b>don't enter yet</b>.
2️⃣ Price turns back and takes that breakout's stop loss.
3️⃣ A 1H candle closes back past the breakout's entry → we enter in the <b>breakout's direction</b> (BUY or SELL).
🛑 Stop loss: at the end of the dip. It follows price later, and you get a message when it moves.
Signals are rare: about one a week for BTC, ETH and ZEC together.`
    : REV ? `🔻 4H close <b>above</b> the 20-candle high → <b>SELL</b>
🟢 4H close <b>below</b> the 20-candle low → <b>BUY</b>
🛑 Stop loss: ${STOP_PCT}% from your entry. It never moves.
🎯 Closing price: in the alert. It can move after a 4H candle, and you get a message when it does.`
    : `🟢 4H close <b>above</b> the 20-candle high, all four checks agree → <b>BUY</b>
🔻 4H close <b>below</b> the 20-candle low, all four checks agree → <b>SELL</b> (BTC and ETH only, half size)
🛑 Stop loss: 2×ATR. It follows price, and you get a message when it moves.
🎯 No closing price: the trade ends when the stop is hit.`;
  return `🔁 <b>Addis 4H switched to the ${SHORT[RULE]} signal</b>
${NOW_ON.since > now ? `It starts at ${eat(NOW_ON.since)}.` : SEC ? "It counts from now on." : "It counts from the next 4H close."}
${how}

${T2Y}

${open.length ? `Trades that are still open from before the switch: ${open.join(", ")}. You keep getting their messages until they close.` : "No trade from before the switch is open."}
<i>Not financial advice. Only risk money you can lose.</i>`;
}

const tick = (ok) => ok ? "✅" : "❌";
function checksLine(ck, dir = 1) {
  const brk = ENTRY === "donchian" && ck.brkLevel != null ? `${tick(ck.breakout)} Breakout (close ${dir > 0 ? "above the 20-candle high" : "below the 20-candle low"} ${fmt(ck.brkLevel)}) · ` : "";
  const main = brk + F.KEYS.filter((k, b) => NEED & (1 << b)).map((k) => `${tick(ck[k])} ${F.FILTERS[k].name}`).join(" · ");
  const plus = F.KEYS.filter((k, b) => PLUS & (1 << b)).map((k) => `${tick(ck[k])} ${F.FILTERS[k].name}`).join(" · ");
  return main + (plus ? `\nA+ check: ${plus}` : "");
}
function eventMessage(sym, ev, res, source, livePrice) {
  if (res.rule === "reverse") return revMessage(sym, ev, res, source, livePrice);
  if (res.rule === "second" && ev.type === "signal") return secondSignal(sym, ev, res, source, livePrice);
  const rule = res.rule, off = RULE !== rule, tf = rule === "second" && ev.type !== "stop" ? "1H" : "4H", tag = `<b>${sym.name} · ${NAME[rule]}</b>${before(rule)}`;
  const closeT = ev.t + TF_SEC;
  const late = now - closeT > LATE_SEC;
  const lateHead = late ? `⏰ <b>Late alert</b> — the ${tf} candle closed at ${eat(closeT)}, ${ago(closeT)} ago.\n` : "";
  if (ev.type === "signal" && SYSTEM === "filters") {
    const side = ev.dir > 0 ? "BUY" : "SELL";
    const short = riskLines(sym, ev.dir);
    const what = (ENTRY === "donchian" ? ["Breakout"] : []).concat(NEED_NAMES).join(" + ");
    const head = ev.aplus ? `⭐ <b>A+ ${side} setup</b> — ${what} + 1D structure agree` : `<b>${side} signal</b> — ${what} agree`;
    return `${lateHead}${ev.dir > 0 ? "🟢" : "🔻"} ${tag} — ${head}
${checksLine(ev.checks, ev.dir)}${ev.checks && ev.checks.gap ? "\n💪 <b>Strong push</b> — the breakout left a fair value gap (these tested +0.52R vs +0.44R per trade)" : ""}
Close <b>${fmt(ev.price)}</b>
${late ? `Planned entry: next candle open at ${eat(closeT)}` : `Enter: market order now (next candle opened ${eat(closeT)})`}
Stop: <b>${fmt(ev.stop)}</b> (2×ATR, ${pct(ev.stop, ev.price)}), then trail to the 10-candle ${ev.dir > 0 ? "low" : "high"}${sizeLine(ev.price, ev.stop, ev.dir)}${late ? lateSignalAdvice(ev, res, livePrice) : ""}${short}
${ev.trend ? `${ev.dir > 0 ? "📈 Above" : "📉 Below"} its ${ev.trend.len || 200}-day average (${fmt(ev.trend.close)} vs ${fmt(ev.trend.sma)}) ✅\n` : ""}${WATCH(sym)}${T2Y}${T1(sym)}
<i>${source} · candle ${when(ev.t)}</i>`;
  }
  if (ev.type === "signal") {
    const side = ev.dir > 0 ? "BUY" : "SELL";
    const short = ev.dir < 0 ? `\n⚠️ Short trades were not backtested positive — long only is the tested system.` : "";
    return `${lateHead}${ev.dir > 0 ? "🟢" : "🔻"} ${tag} — <b>${side} signal</b>
The 4H candle closed at <b>${fmt(ev.price)}</b>, ${ev.dir > 0 ? "above the 20-candle high" : "below the 20-candle low"} (${fmt(ev.level)}).
${late ? `Planned entry: next candle open at ${eat(closeT)}` : `Enter: market order now (next candle opened ${eat(closeT)})`}
Stop: <b>${fmt(ev.stop)}</b> (2×ATR, ${pct(ev.stop, ev.price)})${sizeLine(ev.price, ev.stop, ev.dir)}${late ? lateSignalAdvice(ev, res, livePrice) : ""}${short}
${sym.tested}
<i>${source} · candle ${when(ev.t)}</i>`;
  }
  if (ev.type === "stop") {
    const open = res.position ? `\nOpen trade: ${R(res.position.openR)} (entry ${fmt(res.position.entry)})` : "";
    return `${lateHead}🔼 ${tag} — <b>move your stop to ${fmt(ev.stop)}</b> (was ${fmt(ev.from)})
New 10-candle ${ev.dir > 0 ? "low" : "high"} after the ${eat(closeT)} close; price ${fmt(ev.price)}.${open}
<i>${source}</i>`;
  }
  if (ev.type === "exit") {
    const tr = res.trades.find((x) => x.exitT === (ev.exitT || ev.t));
    const net = tr ? D.netR(tr, COST) : ev.r;
    const p = paperOf(state, sym.name, rule);
    const told = tr && state.sent[`${sym.name}|${rule}|livestop|${tr.t}`];
    return `${told ? "" : lateHead}${told ? "📒" : "🔴"} ${tag} — <b>${told ? "final result of the stopped trade" : `stop hit at ${fmt(ev.price)}`}</b>
Trade closed: <b>${R(net)}</b> after fees and funding (${R(ev.r)} before), entry ${fmt(ev.entry)}. ${off ? `${SHORT[rule]} is switched off, so it gives no new signals for now.` : `Waiting for the next ${SYSTEM === "filters" ? "signal" : "breakout"}.`}
📒 Paper trades with ${SHORT[rule]} since ${sinceText(rule)}: ${p.n} trade${p.n === 1 ? "" : "s"}, ${p.wins} win${p.wins === 1 ? "" : "s"}, <b>${R(p.total)}</b>
<i>${source} · candle ${when(ev.t)}</i>`;
  }
  return null;
}

function earlyMessage(sym, res, live, source) {
  const closeT = live.t + TF_SEC;
  const mins = Math.max(0, Math.round((closeT - now) / 60));
  return `⚡ <b>${sym.name} · ${SYS_NAME}</b> — <b>breakout forming</b>
Price ${fmt(live.c)} is above the 20-candle high (${fmt(res.hi20)}) while the 4H candle is still open.
It becomes a BUY signal only if the candle <b>closes</b> above ${fmt(res.hi20)} at ${eat(closeT)} (in about ${mins >= 60 ? Math.floor(mins / 60) + "h " : ""}${mins % 60} min).
Don't buy yet — wait for the close message.
<i>${source}</i>`;
}

// the stop is hit while the 4H candle is still open: say so now, not up to 4 hours later
function liveStop(res, live) {
  if (!live) return null;
  const q = res.pending, rev = q ? q.target != null : !!(res.position && res.position.target != null), own = q && rev ? live.o * (1 - q.dir * STOP_PCT / 100) : q && q.stop;
  const p = res.position || (q ? { dir: q.dir, entry: live.o, stop: own, stop0: own, target: q.target, entryT: live.t } : null);
  if (!p) return null;
  const at = (price, how) => ({ ...p, price, how, net: D.netR({ dir: p.dir, entry: p.entry, stop0: p.stop0, t: p.entryT, exit: price, exitT: live.t }, COST) });
  const T = p.target, open = rev && (p.dir > 0 ? live.o >= T : live.o <= T);
  if (!res.position && (rev ? open : p.dir > 0 ? live.o <= p.stop : live.o >= p.stop)) return null;      // opened beyond the stop (reverse: the closing price): never entered
  if (open) return at(live.o, "target");
  if (p.dir > 0 ? live.l <= p.stop : live.h >= p.stop) return at(p.dir > 0 ? Math.min(live.o, p.stop) : Math.max(live.o, p.stop), "stop");
  if (rev && (p.dir > 0 ? live.h >= T : live.l <= T)) return at(T, "target");
  return null;
}
function liveStopMessage(sym, h, live, source, rule) {
  const up = h.how === "target" ? h.dir > 0 : h.dir < 0;
  return `${h.how === "target" ? (h.net > 0 ? "✅" : "⚪") : "🔴"} <b>${sym.name} · ${NAME[rule]}</b>${before(rule)} — <b>${h.how === "target" ? "closing price reached" : "stop hit"} at ${fmt(h.price)}</b>
Price ${up ? "rose to" : "fell to"} ${fmt(up ? live.h : live.l)} during the open ${rule === "second" ? "1H" : "4H"} candle; now ${fmt(live.c)}.
The ${h.dir > 0 ? "long" : "short"} from ${fmt(h.entry)} is over: about <b>${R(h.net)}</b> after costs. If your ${h.how === "target" ? "closing" : "stop"} order didn't close it, close it now.
<i>${source} · checked every 15 min · the paper result follows at the ${rule === "second" ? "1H" : "4H"} close</i>`;
}

function statusLine(sym, res, source) {
  if (REV) return revStatus(sym, res);
  if (SEC) return secondStatus(sym, res);
  const p = res.position;
  if (SYSTEM === "filters" && !p && !res.pending) {
    const ck = res.now;
    if (res.trendNow && !res.trendNow.above && (res.trendNow.len || 200) === 200) return `• <b>${sym.name}</b>: no trade, price ${fmt(res.last.c)}. Below its 200-day average (${fmt(res.trendNow.sma)}) — no signals until it's back above.`;
    const watch = res.trendNow && res.trendNow.len === 50 ? ` ${res.side < 0 ? "📉 Below" : "📈 Above"} its 50-day average (${fmt(res.trendNow.sma)}) — watching for <b>${res.side < 0 ? "sells" : "buys"}</b>.` : "";
    // buys only and below the 50-day average: nothing can fire, so don't say "watching for buys"
    if (res.trendNow && res.trendNow.len === 50 && !res.trendNow.above && res.side > 0) return `• <b>${sym.name}</b>: no trade, price ${fmt(res.last.c)}. 📉 Below its 50-day average (${fmt(res.trendNow.sma)}) — buys only, so no signals until a daily close is back above.`;
    const n = F.KEYS.filter((k, b) => NEED & (1 << b)).filter((k) => ck[k]).length;
    const lvl = ENTRY === "donchian" ? ` ${res.side < 0 ? `A sell needs a 4H close below <b>${fmt(res.lo20)}</b>` : `A buy needs a 4H close above <b>${fmt(res.hi20)}</b>`} (${pct(res.side < 0 ? res.lo20 : res.hi20, res.last.c)} away) with the filters agreeing.` : "";
    return `• <b>${sym.name}</b>: no trade, price ${fmt(res.last.c)}. Filters now: ${F.KEYS.filter((k, b) => (NEED | PLUS) & (1 << b)).map((k) => `${tick(ck[k])} ${F.FILTERS[k].name}`).join(" · ")} (${n}/${NEED_NAMES.length} needed agree)${watch}${lvl}`;
  }
  if (p) return `• <b>${sym.name}</b>: ${p.aplus ? "⭐ A+ " : ""}in a ${p.dir > 0 ? "long" : "short"} since ${when(p.entryT)} — entry ${fmt(p.entry)}, stop <b>${fmt(p.stop)}</b>, now ${fmt(res.last.c)} (${R(p.openR)})${isLive(res) ? "" : EARLY}`;
  if (res.pending) return `• <b>${sym.name}</b>: ${isLive(res) ? "signal on the last candle — enter at market" : "signal"}, stop ${fmt(res.pending.stop)}${isLive(res) ? "" : EARLY}`;
  return `• <b>${sym.name}</b>: no trade. Buy signal if a 4H candle closes above <b>${fmt(res.hi20)}</b> (${pct(res.hi20, res.last.c)} away); price ${fmt(res.last.c)}`;
}

// ---------- Telegram ----------
function hintFor(d, status) {
  if (/chat not found/i.test(d)) return "this person hasn't pressed Start in the bot yet, or the id is wrong (get it from @userinfobot)";
  if (/bot was blocked/i.test(d)) return "this person blocked the bot; they need to open it and press Start / Unblock";
  if (/bots can't send messages to bots/i.test(d)) return "that id belongs to a bot; use the person's id from @userinfobot";
  if (/kicked|not a member/i.test(d)) return "the bot was removed from this group; add it back";
  if (/Unauthorized/i.test(d) || status === 401) return "TELEGRAM_BOT_TOKEN is wrong; copy it again from @BotFather";
  return "";
}

// one Telegram call. A dropped connection, a 5xx or "too many requests" is tried again; a refusal (wrong id, blocked) is not.
let netDown = false;     // after one full round of failed tries, the rest of this run goes straight to the outbox
async function tg(method, body) {
  let why = "";
  for (let i = 0; ; i++) {
    let wait = WAITS[i];
    try {
      const r = await fetch(`${process.env.TELEGRAM_API || "https://api.telegram.org"}/bot${TOKEN}/${method}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(15000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) return { ok: true, result: j.result };
      why = j.description || `HTTP ${r.status}`;
      if (r.status !== 429 && r.status < 500) return { ok: false, refused: true, status: r.status, why };
      if (r.status === 429 && j.parameters && j.parameters.retry_after) wait = Math.min(30, j.parameters.retry_after) * 1000 + 500;
    } catch (e) { why = "no connection to Telegram"; }
    if (netDown || i >= WAITS.length) { netDown = true; return { ok: false, refused: false, status: 0, why }; }
    await sleep(wait);
  }
}
const chatKey = (id) => createHash("sha256").update(id).digest("hex").slice(0, 12);   // no chat ids in the saved state
const OUTBOX_MAX = 12 * 3600;     // an undelivered message is dropped after 12 hours

async function sendTo(id, text) {
  const r = await tg("sendMessage", { chat_id: id, text, parse_mode: "HTML", disable_web_page_preview: true });
  if (r.ok) return "ok";
  if (r.status === 401) fail(`Telegram refused the bot token (${r.why}). Copy it again from @BotFather.`);
  if (r.refused) { failedChats.set(id, `${r.why}${hintFor(r.why, r.status) ? " → " + hintFor(r.why, r.status) : ""}`); return "refused"; }
  return "retry";
}
// sends to every chat id; one person's problem never stops the others. What the network kept from arriving waits in the
// outbox and goes out at the next run, only to the people who missed it.
async function send(text) {
  if (DRY) { console.log("[dry run]\n" + text + "\n"); return; }
  for (const id of CHATS) {
    if (failedChats.has(id)) continue;
    if (await sendTo(id, text) === "retry") (state.outbox = state.outbox || []).push({ to: chatKey(id), text, t: now });
  }
  if (failedChats.size === CHATS.length) { saveState(state); reportFailures(true); }
}
async function flushOutbox() {
  const box = (state.outbox || []).filter((m) => now - m.t < OUTBOX_MAX);
  state.outbox = [];
  if (!box.length || DRY) { state.outbox = box; return; }
  let sent = 0;
  for (const m of box) {
    const id = CHATS.find((x) => chatKey(x) === m.to);
    if (!id || failedChats.has(id)) continue;
    const res = await sendTo(id, `⏰ <b>Delayed ${ago(m.t)}</b> by a connection problem — check the price before acting.\n${m.text}`);
    if (res === "ok") sent++; else if (res === "retry") state.outbox.push(m);
  }
  console.log(`outbox: ${sent} delayed message(s) delivered, ${state.outbox.length} still waiting`);
}

function reportFailures(fatal) {
  if (!failedChats.size) return;
  const lines = [...failedChats].map(([id, why]) => `chat ${mask(id)}: ${why}`);
  if (fatal) fail(`Telegram refused every recipient — ${lines.join(" | ")}`);
  for (const l of lines) console.log(`::warning title=Telegram recipient not reached::${l}`);
}

function fail(msg) {
  console.log(`::error title=Telegram alerts::${msg}`);
  console.error(msg);
  process.exit(1);
}

// ---------- check the Telegram secrets before doing anything ----------
if (!DRY) {
  if (!TOKEN) fail("The TELEGRAM_BOT_TOKEN secret is empty or missing. Add it under Settings → Secrets and variables → Actions → Repository secrets (exact name, all capitals).");
  if (!CHAT) fail("The TELEGRAM_CHAT_ID secret is empty or missing. Add it under Settings → Secrets and variables → Actions → Repository secrets (exact name, all capitals).");
  if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(TOKEN)) fail("TELEGRAM_BOT_TOKEN doesn't look like a bot token (it should look like 123456789:AA…). Copy it again from @BotFather.");
  const bad = CHATS.filter((id) => !/^-?\d+$/.test(id));
  if (bad.length) fail(`TELEGRAM_CHAT_ID should be numbers separated by commas (like 123456789,987654321), but "${bad[0].slice(0, 3)}…" isn't a number. Get each person's Id from @userinfobot.`);
  const me = await tg("getMe");
  if (!me.ok && me.refused) fail(`Telegram doesn't accept the bot token (${me.why}). Copy it again from @BotFather.`);
  if (!me.ok) {
    if (MODE === "test") fail(`Can't reach Telegram right now (${me.why}). The token wasn't checked; run the test again in a few minutes.`);
    console.log(`::warning title=Telegram not reachable::${me.why}; new messages wait in the outbox for the next run`);
  }
  console.log(`Telegram bot: @${me.ok ? me.result.username : "?"} · sending to ${CHATS.length} recipient(s): ${CHATS.map(mask).join(", ")}`);
}

// ---------- main ----------
function loadState() { try { return JSON.parse(readFileSync(STATE_FILE, "utf8")); } catch { return { sent: {}, summaryDay: "" }; } }
function saveState(s) {
  const cutoff = now - 45 * 86400;
  for (const [k, t] of Object.entries(s.sent)) if (t < cutoff) delete s.sent[k];
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 1));
}

const liveOf = (x, data) => x.rule === "second" ? data.live1 : data.live;      // Second entry trades start inside a 4H candle, so its open 1H candle is checked
const state = loadState();
loadLedger(state);
await flushOutbox();
const status = [], problems = [], opens = {}, items = [];
let sentCount = 0;
for (const sym of cfg.symbols.filter((s) => s.enabled)) {
  let data;
  try { data = await candles(sym); }
  catch (e) { problems.push(`${sym.name}: ${e.message}`); console.error(`${sym.name}: ${e.message}`); continue; }
  let res, others = [];
  if (SYSTEM === "filters") {
    if (!data.daily || data.daily.length < 40) { problems.push(`${sym.name}: not enough daily candles for the filters`); continue; }
    const X = F.context({ "4h": data.c, "1d": data.daily }, "4h");
    let allow = null, T2 = null;
    if (sym.trend200) {
      try { T2 = await trend200(sym.trend200); allow = (k, dir) => { const st = T2.at(data.c[k].t + TF_SEC); return dir > 0 && !!(st && st.above); }; }
      catch (e) { problems.push(`${sym.name}: 200-day check failed (${e.message}) — no signals this run`); allow = () => false; }
    } else if (sym.trend50) {
      T2 = trendN(data.daily, 50);
      allow = (k, dir) => { const st = T2.at(data.c[k].t + TF_SEC); return !!st && (dir > 0 ? st.above : !st.above); };
    }
    res = (ENTRY === "donchian" ? F.replayDonchian : F.replayFilters)(X, { need: NEED, plus: PLUS, sides: sym.sides || "long", allow });
    if (T2) {
      res.trendNow = T2.at(now);
      for (const ev of res.events) if (ev.type === "signal") ev.trend = T2.at(ev.t + TF_SEC);
      // which side the system is watching now, and that side's checks on the last closed candle
      res.side = sym.trend50 && res.trendNow && !res.trendNow.above && (sym.sides || "long") === "both" ? -1 : 1;
      if (res.side < 0) res.now = F.checks(X, data.c.length - 1, -1);
    }
    res.rule = "normal";
    const v = F.replayReverse(X, { stopPct: STOP_PCT, sides: "both" }); v.rule = "reverse";
    const all = { normal: res, reverse: v };
    try { const h = await hourly(sym); data.live1 = h.live; all.second = F.replaySecond(X, h.closed, { sides: "both" }); all.second.rule = "second"; }
    catch (e) { problems.push(`${sym.name}: ${e.message}`); console.error(`${sym.name}: ${e.message}`); if (SEC) continue; }
    res = all[RULE]; others = RULES.filter((x) => x !== RULE && all[x]).map((x) => all[x]);
  } else { res = D.replay(data.c, { sides: sym.sides || "long" }); res.rule = "normal"; }
  const runs = [res, ...others];
  runs.forEach((x) => recordPaper(state, sym, x));
  status.push(statusLine(sym, res, data.source));
  opens[sym.name] = res.position && isLive(res) ? D.netR({ dir: res.position.dir, entry: res.position.entry, stop0: res.position.stop0, t: res.position.entryT, exit: res.last.c, exitT: res.last.t }, COST) : null;
  items.push({ sym, data, res, others, runs });
  for (const x of runs) {
    const open = sym.watchOnly || !isLive(x) ? null : bookOf(x, !!liveStop(x, liveOf(x, data)));
    if (open) book.set(x === res ? sym.name : `${sym.name} (${SHORT[x.rule]})`, open);
  }
}
// tell everybody once when the master switch changes (an emptied cache doesn't count as a change)
const told = state.toldRule || (state.strategy === "reverse3" ? "reverse" : null);
if (MODE === "auto" && items.length && told !== RULE) {
  if (told || now - NOW_ON.since < 3 * 86400) {
    await send(switchMessage(items.flatMap((x) => x.others.filter((o) => isLive(o) && !liveStop(o, liveOf(o, x.data))).map((o) => { const p = o.position || o.pending; return `${x.sym.name} ${p.dir > 0 ? "buy" : "sell"} (${SHORT[o.rule]}), stop ${fmt(p.stop)}`; }))));
    sentCount++;
  }
  state.toldRule = RULE;
}
// the entry candle of the trade an event belongs to
function entryOf(res, ev) {
  if (ev.type === "signal") return ev.t + TF_SEC;
  if (ev.entryT) return ev.entryT;
  const t = res.trades.find((x) => x.t <= ev.t && ev.t <= x.exitT);
  return t ? t.t : res.position && res.position.entryT <= ev.t ? res.position.entryT : 0;
}
// second pass: the messages, now that the open trades of every symbol are known
for (const { sym, data, res, runs } of items) {
  const fresh = now - (res.last.t + TF_SEC) < 8 * 3600;        // ignore stale data
  console.log(`${sym.name}: ${data.c.length} candles from ${data.source}, last closed ${when(res.last.t)}${fresh ? "" : " (stale)"}`);
  if (MODE !== "auto" || !fresh) continue;
  // early warning: the live (still open) candle is above the breakout level — once per candle
  if (SYSTEM !== "filters" && cfg.earlyWarning !== false && data.live && !res.position && !res.pending && data.live.h > res.hi20 && data.live.c > res.hi20) {
    const key = `${sym.name}|early|${data.live.t}`;
    if (!state.sent[key]) { await send(earlyMessage(sym, res, data.live, data.source)); state.sent[key] = now; sentCount++; }
  }
  // every event since the previous run (first run: only the last candle). Capped at 3 days.
  state.lastT = state.lastT || {};
  const fromT = Math.max(state.lastT[sym.name] != null ? state.lastT[sym.name] + 1 : res.last.t, now - 3 * 86400);
  state.lastT[sym.name] = res.last.t;
  const say = async (key, msg) => { if (state.sent[key] || !msg) return; await send(msg); state.sent[key] = now; sentCount++; };
  // the signal that is on, then trades that are still open from the other one: their stop moves and their end, no new signals
  for (const x of runs) {
    const id = `${sym.name}|${x.rule}|`, hit = isLive(x) ? liveStop(x, liveOf(x, data)) : null;
    if (hit) await say(`${id}livestop|${hit.entryT}`, liveStopMessage(sym, hit, liveOf(x, data), data.source, x.rule));
    const evs = x.events.filter((e) => e.t >= fromT && ["signal", "stop", "target", "exit"].includes(e.type) && (e.type !== "signal" || x === res) && mine(x.rule, entryOf(x, e)));
    for (const ev of evs) {
      const move = ev.type === "stop" || ev.type === "target";
      if (move && !cfg.stopUpdates) continue;
      // stop (or closing price) moves: only the newest one still matters, and none once the trade is closed
      if (move && evs.some((e) => e.t > ev.t && (e.type === ev.type || e.type === "exit"))) continue;
      await say(`${id}${ev.type}|${ev.t}`, eventMessage(sym, ev, x, data.source, data.live ? data.live.c : null));
    }
  }
}

const today = new Date().toISOString().slice(0, 10);
const hourUTC = new Date().getUTCHours();
const wantSummary = MODE === "test" || MODE === "summary" || (MODE === "auto" && hourUTC >= cfg.dailySummaryHourUTC && state.summaryDay !== today);
if (wantSummary) {
  const head = MODE === "test" ? "✅ <b>Addis 4H alerts are working</b>" : `☀️ <b>Daily status · ${SYS_NAME}</b>`;
  const body = status.length ? status.join("\n") : "No symbol could be loaded.";
  // paper-trading scorecard (net of fees and funding)
  const names = cfg.symbols.filter((s) => s.enabled).map((s) => s.name);
  let all = 0, sized = 0, n = 0, w = 0;
  const rows = names.map((nm) => {
    const p = paperOf(state, nm); all += p.total; sized += p.sized; n += p.n; w += p.wins;
    const o = opens[nm] != null ? ` · open ${R(opens[nm])}` : "";
    return `• ${nm}: ${p.n} closed${p.n ? `, ${p.wins} win${p.wins === 1 ? "" : "s"}, ${R(p.total)}` : ""}${o}`;
  });
  const acct = cfg.riskPct ? ` ≈ ${(sized * cfg.riskPct).toFixed(1)}% of the account at ${cfg.riskPct}% risk${SELL_SIZE !== 1 ? `, sells ${SELL_SIZE === 0.5 ? "half size" : SELL_SIZE + "×"} since 22 Dec` : ""}` : "";
  const score = `\n\n📒 <b>Paper trades with ${SHORT[RULE]} since ${sinceText()}</b> (after fees + funding)\n${rows.join("\n")}\nTotal: <b>${R(all)}</b> over ${n} closed trade${n === 1 ? "" : "s"}${n ? acct : ""}`;
  const openPct = [...book.values()].reduce((a, b) => a + b.pct, 0);
  const olds = items.flatMap((x) => x.others.filter((o) => o.position && isLive(o)).map((o) => ({ sym: x.sym, o }))).map(({ sym, o }) => `• <b>${sym.name}</b> (${SHORT[o.rule]}): ${o.position.dir > 0 ? "buy" : "sell"} from ${fmt(o.position.entry)}, stop <b>${fmt(o.position.stop)}</b>${o.position.target ? `, close at <b>${fmt(o.position.target)}</b>` : ""} (${R(o.position.openR)})`);
  const other2 = RULES.filter((x) => x !== RULE && BOOKS[x].since !== Infinity).map((x) => { const P = names.reduce((a, nm) => { const p = paperOf(state, nm, x); return { n: a.n + p.n, t: a.t + p.total }; }, { n: 0, t: 0 }); return `\n${SHORT[x]} while it was on: ${P.n} closed, ${R(P.t)}`; }).join("");
  const oldText = olds.length ? `\n\n🕰 <b>Still open from before the switch</b>\n${olds.join("\n")}` : "";
  const risk = `\n\n🧮 <b>Open risk now: ${pc1(openPct)}</b>${MAX_RISK ? ` of ${pc1(MAX_RISK)}${openPct > MAX_RISK + 1e-9 ? " 🚨 over the limit" : ""}` : ""}${book.size ? ` (${bookText([...book])})` : " — no open trades"}`;
  const warn = problems.length ? `\n\n⚠️ ${problems.join("\n⚠️ ")}` : "";
  await send(`${head}\n${body}${oldText}${risk}${score}${other2}\n\n${T2Y}${warn}\n<i>Not financial advice.</i>`);
  if (MODE === "auto") state.summaryDay = today;
  sentCount++;
}
saveState(state);
if (!DRY || process.env.LEDGER_FILE) saveLedger(state);
if ((state.outbox || []).length) console.log(`::warning title=Telegram::${state.outbox.length} message(s) wait in the outbox; the next run sends them`);
reportFailures(false);
if (MODE === "test" && !DRY) console.log(`test message delivered to ${CHATS.length - failedChats.size} of ${CHATS.length} recipient(s)`);
console.log(`done — ${sentCount} message(s) sent${problems.length ? `, ${problems.length} symbol(s) failed` : ""}`);
if (problems.length && !status.length) process.exit(1);
