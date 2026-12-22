// UI check of the Reverse signal mode (phone size) + gold on the Analysis tab + dry run of the Telegram job
import { chromium, devices } from "playwright";
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
mkdirSync("snaps", { recursive: true });
const b = await chromium.launch({ channel: "chrome" }), errs = [];
const p = await (await b.newContext({ ...devices["Pixel 5"] })).newPage(); p.on("pageerror", (e) => errs.push(e.message));
await p.goto("file://" + resolve("docs/index.html")); await p.click('#views button[data-view="bt"]'); await p.waitForTimeout(1000);
await p.click('#btModes button[data-mode="reverse"]'); await p.selectOption("#btPeriod", "since2018"); await p.selectOption("#btSide", "both"); await p.click("#btRun");
await p.waitForFunction(() => /done —|Couldn't/.test(document.getElementById("btProg").textContent), null, { timeout: 300000 });
const tx = async (q) => (await p.textContent(q)).replace(/\s+/g, " ");
console.log("PROG", await tx("#btProg")); console.log("HEAD", await tx("#rvHead"));
console.log("TABLE", (await p.$$eval("#rvTable tr", (x) => x.map((e) => e.innerText.replace(/\s+/g, " ")))).join("\n      ")); console.log("NOTE", await tx("#rvNote"));
await p.click('#rvTable a[data-rv="trailp3"]'); await p.waitForTimeout(1500); console.log("TRADES", await tx("#rvTradesNote"), await p.$$eval("#rvTrades tr", (x) => x.length + " rows · " + x[0].innerText.replace(/\s+/g, " ")));
await p.locator("#btRResults > section").first().screenshot({ path: "snaps/v56-rev.jpg", type: "jpeg", quality: 85 });
console.log("visible in reverse mode:", await p.$$eval(".bt-controls label, .bt-controls button", (x) => x.filter((e) => e.offsetParent).map((e) => e.innerText.split("\n")[0].slice(0, 24)).join(" | ")));
p.on("console", (m) => /^TR/.test(m.text()) && console.log(m.text()));
await p.evaluate(() => { document.addEventListener("click", (e) => console.log("TR click " + e.target.tagName + " " + e.target.id + " " + e.target.textContent.trim().slice(0, 30)), true); const f = rvRender; window.rvRender = rvRender = (o) => { console.log("TR rvRender " + new Error().stack.split("\n").slice(2, 5).join("<")); return f(o); }; });
for (const m of ["trend", "intraday", "reverse"]) { await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(400); await p.click(`#btModes button[data-mode="${m}"]`); await p.waitForTimeout(300); console.log("mode", m, await p.evaluate(() => btMode()), await p.evaluate(() => ["btResults", "btTResults", "btRResults", "btIntraAll", "btTrendAll", "btRevAll"].filter((i) => !document.getElementById(i).hidden).join(","))); }
await p.click('#views button[data-view="bos"]'); await p.locator("#bsSyms button", { hasText: "XAU" }).first().click(); await p.waitForTimeout(12000); console.log("GOLD", (await tx("#dcTop")).slice(0, 420));
await p.locator("#bsSyms button", { hasText: "ETH" }).first().click(); await p.waitForTimeout(9000); await p.waitForFunction(() => !/checking/.test(document.getElementById("ccBook").textContent), null, { timeout: 60000 });
for (const [e, st, rk] of [["3000", "3100", "1"], ["3000", "2900", "4"]]) { await p.fill("#ccRisk", rk); await p.fill("#ccEntry", e); await p.fill("#ccStop", st); console.log("CALC", (await tx("#ccOut")).slice(0, 200), "|", await tx("#ccBook")); await p.locator("#ccBook").locator("xpath=..").screenshot({ path: `snaps/v56-calc-${rk}.jpg`, type: "jpeg", quality: 85 }); }
const bg = await (await b.newContext()).newPage(); bg.on("pageerror", (e) => errs.push("bg " + e.message)); await bg.goto("file://" + resolve("docs/bg.html")); await bg.waitForTimeout(15000); console.log("BG", (await bg.textContent("body")).replace(/\s+/g, " ").slice(0, 300));
const l = await (await b.newContext({ viewport: { width: 1920, height: 1080 } })).newPage(); l.on("pageerror", (e) => errs.push("live " + e.message));
await l.goto("file://" + resolve("docs/index.html") + "?live=1&since=2026-11-28"); await l.waitForTimeout(45000); console.log("LIVE", (await l.textContent("#lvScore")).replace(/\s+/g, " ")); 
console.log("errors:", errs.join(" | ") || "none"); await b.close();
console.log(execSync("node alerts/test.mjs").toString().trim().split("\n").pop());
console.log(execSync("node alerts/run.mjs", { env: { ...process.env, DRY_RUN: "1", MODE: "test", STATE_FILE: "/tmp/a/state.json", LEDGER_FILE: "/tmp/ledger.json" } }).toString()); console.log(execSync("cat /tmp/ledger.json").toString().slice(0, 900));
