// node alerts/test.mjs — checks delivery, retries, the outbox, the live stop alert and the paper ledger (nothing is really sent)
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
let bad = 0; const ok = (name, c, extra = "") => { console.log(`${c ? "ok  " : "FAIL"} ${name}${c ? "" : "  " + extra}`); if (!c) bad++; };
const box = () => mkdtempSync("/tmp/alerts-");
const per = (...a) => ({ periods: a.map(([rule, since]) => ({ rule, since })) }), DAY0 = "2026-11-28T00:00:00Z", iso = (ms) => new Date(ms).toISOString(), H4 = 14400e3, OPEN = Math.floor(Date.now() / H4) * H4;
const OLD = JSON.stringify(per(["normal", DAY0])), NEW = JSON.stringify(per(["normal", DAY0], ["reverse", iso(OPEN - 3 * H4)])), NEW0 = JSON.stringify(per(["reverse", "2026-01-01T00:00:00Z"]));
function run(dir, env = {}) {
  env = { CONFIG_PATCH: OLD, ...env };
  const sent = join(dir, "sent.txt"); rmSync(sent, { force: true });
  const r = spawnSync("node", ["--import", join(here, "test-mock.mjs"), join(here, "run.mjs")], { encoding: "utf8", env: { ...process.env, TELEGRAM_BOT_TOKEN: "1:" + "a".repeat(35), TELEGRAM_CHAT_ID: "111,222,333", RETRY_WAITS: "1,1,1", STATE_FILE: join(dir, "state.json"), LEDGER_FILE: join(dir, "ledger.json"), SENT: sent, MODE: "auto", ...env } });
  const msgs = existsSync(sent) ? readFileSync(sent, "utf8").trim().split("\n").map((x) => JSON.parse(x)) : [];
  return { code: r.status, out: r.stdout + r.stderr, msgs, state: existsSync(join(dir, "state.json")) ? JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) : null };
}
{ const d = box(), a = run(d, { MODE: "summary" });
  ok("daily summary reaches all 3", a.code === 0 && a.msgs.length >= 3 && new Set(a.msgs.map((m) => m[0])).size === 3, a.out);
  ok("summary title has the system name", a.msgs.some((m) => m[1].includes("Daily status · addis-4H Signals")) && !a.msgs.some((m) => m[1].includes("${")));
  ok("ZEC below its 50-day average isn't called above", a.msgs.some((m) => /ZECUSDT<\/b>: no trade[^\n]*Below its 50-day average[^\n]*buys only/.test(m[1])));
  if (process.argv[2] === "-v") console.log(a.msgs[0][1]);
  ok("summary shows the total open risk", a.msgs.some((m) => /Open risk now: [\d.]+%<\/b> of 2%/.test(m[1])), a.msgs.map((m) => m[1]).join("\n"));
  ok("paper ledger written", existsSync(join(d, "ledger.json")) && Array.isArray(JSON.parse(readFileSync(join(d, "ledger.json"))).trades)); }
{ const a = run(box(), { MODE: "summary", TG: "flaky" }); ok("every second call drops: still all delivered", a.code === 0 && new Set(a.msgs.map((m) => m[0])).size === 3 && !(a.state.outbox || []).length, a.out); }
{ const d = box(), a = run(d, { MODE: "summary", TG: "down" });
  ok("Telegram down: job doesn't fail, 3+ messages wait", a.code === 0 && a.msgs.length === 0 && a.state.outbox.length >= 3, a.out);
  ok("no chat id in the saved state", !/"(111|222|333)"/.test(JSON.stringify(a.state)));
  const n = a.state.outbox.length, b = run(d);
  ok("next run delivers them, marked as delayed", b.msgs.filter((m) => m[1].startsWith("⏰ <b>Delayed")).length === n && b.state.outbox.length === 0, b.out);
  const c = run(d); ok("and only once", !c.msgs.some((m) => m[1].startsWith("⏰ <b>Delayed")), c.out); }
{ const d = box(), a = run(d, { MODE: "summary", TG: "one-drops" });
  ok("one person's line drops: the others get it, theirs waits", new Set(a.msgs.map((m) => m[0])).size === 2 && a.state.outbox.length >= 1, a.out);
  const b = run(d); ok("then only that person gets it", b.msgs.filter((m) => /Delayed/.test(m[1])).every((m) => m[0] === "222") && b.msgs.some((m) => /Delayed/.test(m[1])), b.out); }
{ const a = run(box(), { MODE: "summary", TG: "blocked" }); ok("a person who blocked the bot isn't queued", a.code === 0 && !(a.state.outbox || []).length && /blocked the bot/.test(a.out), a.out); }
{ const d = box(); run(d); const a = run(d, { SPIKE: "1" }), h = a.msgs.filter((m) => /stop hit at/.test(m[1]) && /open 4H candle/.test(m[1]));
  ok("stop hit inside the open candle is reported now", h.length >= 3, a.out + JSON.stringify(a.msgs));
  const b = run(d, { SPIKE: "1" }); ok("and only once", !b.msgs.some((m) => /open 4H candle/.test(m[1]))); if (process.argv[2] === "-v" && h[0]) console.log(h[0][1]); }
{ const d = box(), rec = { sym: "BTCUSDT", sys: "filters", dir: -1, t: Date.UTC(2026, 11, 3, 8) / 1000, exitT: Date.UTC(2026, 11, 14) / 1000, entry: 1, stop0: 2, exit: 1, net: 3.78 };
  writeFileSync(join(d, "ledger.json"), JSON.stringify({ trades: [rec, { ...rec, t: Date.UTC(2026, 10, 26) / 1000 }] })); const a = run(d);
  const t = JSON.parse(readFileSync(join(d, "ledger.json"))).trades;
  ok("cache lost: the paper record comes back from the repo file", t.some((x) => x.net === 3.78) && a.code === 0, a.out); ok("trades of the older rule aren't counted", !t.some((x) => x.t < Date.UTC(2026, 10, 28) / 1000)); }
{ // a fresh sell on BTC and ETH: walk the clock back so that the breakout candle has just closed
  let sig = [], big = [];
  for (let left = 14; left >= 1 && !sig.length; left--) { sig = run(box(), { FALL: String(left) }).msgs.filter((m) => m[0] === "111" && /SELL s/.test(m[1])); if (sig.length) big = run(box(), { FALL: String(left), CONFIG_PATCH: JSON.stringify({ ...per(["normal", DAY0]), maxTotalRiskPct: 0.75, accountUSDT: 1000 }) }).msgs.filter((m) => m[0] === "111" && /SELL s/.test(m[1])); }
  if (process.argv[2] === "-v") console.log([sig[0], big[0]].map((m) => m && m[1]).join("\n---\n"));
  ok("sell signals say half size", sig.length > 0 && sig.every((m) => /Size: <b>half<\/b> \(0\.5% risk instead of 1%\)/.test(m[1])), JSON.stringify(sig));
  ok("a late alert in the entry candle isn't called skipped", sig.every((m) => !/<b>Skip:/.test(m[1])), JSON.stringify(sig));
  ok("and count the other coin's trade", sig.some((m) => /Total open risk with this trade: <b>1%<\/b> of 2%/.test(m[1]) && /2 trades in the same direction/.test(m[1])), JSON.stringify(sig));
  ok("over the limit: a warning with what is left", big.some((m) => /🚨 <b>Total risk 1% — over the 0\.75% limit/.test(m[1]) && /at most 0\.25%/.test(m[1])), JSON.stringify(big));
  ok("position size uses the half risk", big.some((m) => /Size at 0\.5% risk of/.test(m[1])), JSON.stringify(big)); }
// ---------- the reverse strategy (main strategy since 25 Dec 2026) ----------
const say = (m) => process.argv[2] === "-v" && m && console.log(m[1] + "\n");
{ const d = box(), a = run(d, { CONFIG_PATCH: NEW }), sw = a.msgs.filter((m) => /switched to the Reverse signal/.test(m[1])); say(sw[0]);
  ok("the switch is announced once to everybody", a.code === 0 && sw.length === 3 && /\+9%, 50% of trades won, worst drop 31%/.test(sw[0][1]) && !/undefined|NaN|\$\{/.test(sw[0][1]), a.out);
  const b = run(d, { CONFIG_PATCH: NEW }); ok("and not again", b.code === 0 && !b.msgs.some((m) => /switched to the Reverse signal/.test(m[1])), b.out);
  ok("the old and the new record are separate files", existsSync(join(d, "ledger-reverse.json")) && JSON.parse(readFileSync(join(d, "ledger-reverse.json"))).trades.every((t) => t.sys === "reverse3") && JSON.parse(readFileSync(join(d, "ledger.json"))).trades.every((t) => t.sys === "filters"));
  const c = run(d, { CONFIG_PATCH: NEW, MODE: "summary" }), m = c.msgs[0]; say(m); ok("summary of the reverse strategy", m && /Daily status · addis-4H Reverse/.test(m[1]) && !/undefined|NaN|Filters now/.test(m[1]) && /2-year test/.test(m[1]), c.out); }
{ let sig = [], mv = [], ex = [], live = [];
  for (let i = 1; i <= 45; i++) { const d = box(), a = run(d, { SEED: String(i * 977), FALL: String(i % 9), CONFIG_PATCH: NEW0 }), one = a.msgs.filter((m) => m[0] === "111"); sig = sig.concat(one.filter((m) => /<b>(BUY|SELL) signal<\/b>/.test(m[1]))); mv = mv.concat(one.filter((m) => /move your closing price/.test(m[1]))); ex = ex.concat(one.filter((m) => /stop loss hit|closing price reached/.test(m[1]))); }
  say(sig[0]); say(mv[0]); say(ex[0]);
  ok("a falling breakout gives BUY signals", sig.length > 0 && sig.some((m) => /BUY signal/.test(m[1]) && /below the 20-candle low/.test(m[1])) && sig.every((m) => !/half/.test(m[1]) && /2-year test/.test(m[1]) && !/undefined|NaN/.test(m[1])), JSON.stringify(sig));
  ok("stop loss is 3% from the price", sig.every((m) => { const n = (x) => +x.replace(/,/g, ""), p = n(m[1].match(/closed at <b>([\d.,]+)/)[1]), s = n(m[1].match(/Stop loss: <b>([\d.,]+)/)[1]); return Math.abs(Math.abs(s / p - 1) - 0.03) < 0.001; }));
  ok("exits are told", ex.length > 0 && ex.every((m) => !/undefined|NaN/.test(m[1])), String(ex.length)); console.log(`     (${sig.length} signals, ${mv.length} moves, ${ex.length} exits seen)`); }
{ // the master switch, both ways, while trades are open
  const d = box(), P1 = JSON.stringify(per(["normal", DAY0], ["reverse", iso(OPEN)])), P2 = JSON.stringify(per(["normal", DAY0], ["reverse", iso(OPEN)], ["normal", iso(Date.now() - 1000)])); run(d);
  const a = run(d, { CONFIG_PATCH: P1 }), sw = a.msgs.find((m) => /switched to the Reverse/.test(m[1])); say(sw);
  ok("open trades of the other signal are named in the announcement", sw && /still open from before the switch: BTCUSDT sell \(Normal\)/.test(sw[1]), a.out);
  ok("no new signal before the switch", !a.msgs.some((m) => /(BUY|SELL) signal<\/b>/.test(m[1])));
  const sm = run(d, { CONFIG_PATCH: P1, MODE: "summary" }).msgs[0]; ok("summary lists them and both records", /Still open from before the switch/.test(sm[1]) && /Normal while it was on: \d+ closed/.test(sm[1]) && !/undefined|NaN/.test(sm[1]), sm[1]);
  const b = run(d, { CONFIG_PATCH: P1, SPIKE: "1" }), h = b.msgs.filter((m) => /from before the switch/.test(m[1]) && /stop hit/.test(m[1])); say(h[0]);
  ok("and their stop is still reported", h.length >= 3, b.out + JSON.stringify(b.msgs.map((m) => m[1].slice(0, 90))));
  const c = run(d, { CONFIG_PATCH: P2 }), n = c.msgs.filter((m) => /switched to the Normal/.test(m[1])); say(n[0]); ok("switching back is announced too", n.length === 3 && /\+142%/.test(n[0][1]) && !/undefined|NaN/.test(n[0][1]), c.out);
  ok("and only once", !run(d, { CONFIG_PATCH: P2 }).msgs.some((m) => /switched to/.test(m[1])));
  const e = run(d, { CONFIG_PATCH: P2, MODE: "summary" }).msgs[0]; say(e); ok("summary of Normal after switching back", /addis-4H Signals/.test(e[1]) && !/undefined|NaN/.test(e[1])); }
{ // ---------- the Second entry signal ----------
  const { createRequire } = await import("node:module"), F = createRequire(import.meta.url)("./dfilters.js"), { path, group } = await import("./test-path.mjs"), T = Math.floor(Date.now() / 1000), got = { signal: [], stop: [], exit: [], open: [], sweep: [], first: [] };
  for (let seed = 1; seed < 1400 && (got.signal.length < 3 || got.exit.length < 2 || got.stop.length < 2 || !got.open.length || !got.sweep.length); seed++) {
    const h = path(seed * 7919, T), cl = (a, s) => a.filter((x) => x.t + s <= T), c = cl(group(h, 14400), 14400).slice(-999), R = F.replaySecond(F.context({ "4h": c, "1d": cl(group(h, 86400), 86400) }, "4h"), cl(h, 3600).slice(-1999)), from = c[c.length - 1].t;
    for (const e of R.events) if (e.t >= from - (e.type === "signal" ? 40 * 3600 : 0) && got[e.type] && (e.type !== "stop" || R.position)) got[e.type].push(seed * 7919);      // a stop move of a trade that has ended since is rightly not told
    if (R.position) got.open.push(seed * 7919); if (R.setup) got[R.setup.step === 2 ? "sweep" : "first"].push(seed * 7919); }
  const S0 = JSON.stringify(per(["normal", DAY0], ["second", "2026-11-29T00:00:00Z"])), clean = (m) => !/undefined|NaN|\$\{|null/.test(m[1]);
  console.log("     (paths found: " + Object.entries(got).map(([k, v]) => `${k} ${v.length}`).join(", ") + ")");
  const go = (seed, env = {}, d = box()) => ({ d, ...run(d, { ...env, CONFIG_PATCH: env.CONFIG_PATCH || S0, SEEDPATH: String(seed) }) });
  const sd = box(); writeFileSync(join(sd, "state.json"), JSON.stringify({ sent: {}, toldRule: "second", goldSrc: "PAXG", lastT: Object.fromEntries(["BTCUSDT", "ETHUSDT", "ZECUSDT"].map((n) => [n, T - 48 * 3600])) }));      // the previous run was two days ago
  const sg = go(got.signal[0], {}, sd), one = sg.msgs.filter((m) => /Second entry<\/b> — <b>(BUY|SELL) signal/.test(m[1])); say(one[0]); ok("Second entry signal goes to everybody", one.length >= 3 && one.every(clean) && /\+64%/.test(one[0][1]) && /Stop loss: <b>/.test(one[0][1]), sg.out);
  ok("and only once", !run(sg.d, { SEEDPATH: String(got.signal[0]), CONFIG_PATCH: S0 }).msgs.some((m) => /signal<\/b>/.test(m[1])));
  const mv = go(got.stop[0]).msgs.filter((m) => /Second entry<\/b> — <b>move your stop/.test(m[1])); say(mv[0]); ok("stop moves are told", mv.length >= 3 && mv.every(clean));
  const ex = go(got.exit[0]).msgs.filter((m) => /Second entry<\/b> — <b>stop hit at/.test(m[1])); say(ex[0]); ok("the end of a trade is told, with its record", ex.length >= 3 && ex.every(clean) && /Paper trades with Second entry since/.test(ex[0][1]));
  const lv = go(got.open[0], { CRASH: "1" }).msgs.filter((m) => /open 1H candle/.test(m[1])); say(lv[0]); ok("a stop hit inside the open 1H candle is told now", lv.length >= 3 && lv.every(clean));
  const sm = go(got.sweep[0], { MODE: "summary" }).msgs[0]; say(sm); ok("summary explains the set-up", /Daily status · addis-4H Second entry/.test(sm[1]) && /if a 1H candle closes/.test(sm[1]) && clean(sm), sm[1]);
  const d = box(), P0 = JSON.stringify(per(["normal", DAY0], ["reverse", iso(Date.now() - 9 * 3600e3)])), P3 = JSON.stringify(per(["normal", DAY0], ["reverse", iso(Date.now() - 9 * 3600e3)], ["second", iso(Date.now() - 5000)])); run(d, { SEEDPATH: "7919", CONFIG_PATCH: P0 });
  const w = run(d, { SEEDPATH: "7919", CONFIG_PATCH: P3 }).msgs.filter((m) => /switched to the Second entry signal/.test(m[1])); say(w[0]); ok("the switch is announced once", w.length === 3 && w.every(clean) && !run(d, { SEEDPATH: "7919", CONFIG_PATCH: P3 }).msgs.some((m) => /switched to/.test(m[1])));
  ok("its record has its own file", existsSync(join(sg.d, "ledger-second.json")) && JSON.parse(readFileSync(join(sg.d, "ledger-second.json"))).trades.every((t) => t.sys === "second1")); }
{ const f = join(box(), "s.json"), go = (x) => spawnSync("node", [join(here, "..", "tools", "switch.mjs"), x], { encoding: "utf8", env: { ...process.env, SWITCH_FILE: f } }), rd = () => JSON.parse(readFileSync(f)).periods.map((p) => p.rule).join();
  writeFileSync(f, JSON.stringify({ note: "x", ...per(["normal", DAY0]) })); go("normal"); const a = rd(); go("reverse"); const b = rd(); go("normal"); const c = rd(); go("second"); const c2 = rd(), bad2 = go("sell").status;
  ok("the switch file", a === "normal" && b === "normal,reverse" && c === "normal,reverse,normal" && c2 === "normal,reverse,normal,second" && bad2 === 1, [a, b, c, bad2].join(" | ")); }
console.log(bad ? `${bad} failed` : "all passed"); process.exit(bad ? 1 : 0);
