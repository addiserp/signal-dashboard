// v57 layout on real data: every tab on a phone, switching, back button, live screen, Telegram dry run
import { chromium, devices } from "playwright"; import { execSync } from "node:child_process"; import { mkdirSync } from "node:fs"; import { resolve } from "node:path";
mkdirSync("snaps", { recursive: true });
const b = await chromium.launch({ channel: "chrome" }), errs = [], p = await (await b.newContext({ ...devices["Pixel 5"], deviceScaleFactor: 1.5 })).newPage(); p.on("pageerror", (e) => errs.push(e.message));
const url = "file://" + resolve("docs/index.html"), snap = (n, f) => p.screenshot({ path: `snaps/v58-${n}.jpg`, type: "jpeg", quality: 80, fullPage: !!f }), tx = async (q) => (await p.innerText(q)).replace(/\s+/g, " ");
const st = () => p.evaluate(() => [view, "over " + (document.documentElement.scrollWidth - innerWidth), Object.values(VIEW_EL).filter((i) => !document.getElementById(i).hidden).join("+")].join(" "));
await p.goto(url); await p.click("#riskOk"); await p.waitForFunction(() => document.querySelectorAll("#hmList .badge").length === 4 && a4BookData, null, { timeout: 60000 }); await p.waitForTimeout(4000);
console.log("HOME", await tx("#homeView")); await snap("home", true);
await p.click("#hmScan"); await p.waitForFunction(() => !hmScanning, null, { timeout: 90000 }); console.log("OTHERS", await tx("#hmOthers"));
for (const g of ["chart", "tools", "market", "more"]) { await p.click(`#tabbar button[data-group="${g}"]`); await p.waitForTimeout(g === "chart" ? 9000 : 6000); console.log(g, await st()); await snap(g, g !== "market"); }
for (const [g, v] of [["tools", "bt"], ["market", "movers"], ["market", "signals"]]) { await p.click(`#tabbar button[data-group="${g}"]`); await p.click(`#subnav button[data-v="${v}"]`); await p.waitForTimeout(5000); console.log(v, await st()); await snap(v); }
await p.goBack(); await p.waitForTimeout(500); console.log("back", await st());
await p.click('#hmList .hm-row[data-sym="XAUUSDT"]'); await p.waitForTimeout(8000); await snap("gold"); console.log("gold", await st(), (await tx("#dcTop")).slice(0, 160));
await p.click('[data-go="calc"]'); await p.waitForTimeout(1000); console.log("calc", await st(), await p.inputValue("#ccEntry"), (await tx("#ccOut")).slice(0, 120));
await p.click('#subnav button[data-v="bt"]'); await p.click("#btSyms button >> nth=0");
for (const m of ["reverse", "trend"]) { await p.click(`#btModes button[data-mode="${m}"]`); await p.click("#btRun"); await p.waitForFunction(() => !btBusy, null, { timeout: 300000 }); console.log("run", m, (await tx("#btProg")).slice(0, 120)); await p.evaluate(() => scrollTo(0, 0)); }
await p.reload(); await p.waitForTimeout(3000); console.log("reload", await st());
await p.click('#tabbar button[data-group="chart"]'); for (const n of ["ETHUSDT", "ZECUSDT", "NEARUSDT", "BTCUSDT", "ETHUSDT"]) { await p.locator("#bsSyms button", { hasText: n }).click(); await p.waitForTimeout(250); } await p.waitForTimeout(9000); console.log("fast switching ->", await p.evaluate(() => tlSyms[tlActive].sym + " price " + tlData["4h"].at(-1).c), (await tx("#dcTop")).slice(0, 40));
const l = await (await b.newContext({ viewport: { width: 1920, height: 1080 } })).newPage(); l.on("pageerror", (e) => errs.push("live " + e.message));
await l.goto(url + "?live=1&since=2026-11-28"); await l.waitForTimeout(45000); console.log("LIVE", (await l.innerText("#lvScore")).replace(/\s+/g, " "), "| dialog", await l.evaluate(() => document.getElementById("riskDlg").open)); await l.screenshot({ path: "snaps/v58-live.jpg", type: "jpeg", quality: 75 });
const bg = await (await b.newContext()).newPage(); bg.on("pageerror", (e) => errs.push("bg " + e.message)); await bg.goto("file://" + resolve("docs/bg.html")); await bg.waitForTimeout(3000); console.log("BG", await bg.evaluate(() => JSON.stringify(window.__bgResult)));
console.log("errors:", errs.join(" | ") || "none"); await b.close(); console.log(execSync("node alerts/test.mjs").toString().trim().split("\n").pop());
