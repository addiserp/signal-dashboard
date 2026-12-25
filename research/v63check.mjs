// v63: options levels on the live screen, touch bar, market hours, 4 languages
import { chromium } from "playwright"; import { mkdirSync } from "node:fs"; import { resolve } from "node:path"; import { execSync } from "node:child_process";
mkdirSync("snaps", { recursive: true }); const b = await chromium.launch({ channel: "chrome" }), errs = [], url = "file://" + resolve("docs/index.html"), t = async (l, q) => (await l.innerText(q).catch(() => "-")).replace(/\s+/g, " ");
for (const [n, q] of [["en", "&test=touch"], ["am", "&lang=am&test=touch"], ["ar", "&lang=ar"], ["om", "&lang=om"], ["gold", "&syms=XAUUSDT"], ["nvda", "&syms=NVDAUSDT"], ["eth", "&syms=ETHUSDT"]]) {
  const l = await (await b.newContext({ viewport: { width: 1920, height: 1080 } })).newPage(); l.on("pageerror", (e) => errs.push(n + " " + e.message)); await l.goto(url + "?live=1" + q); await l.waitForTimeout(14000);
  const h1 = await l.evaluate(() => document.querySelector(".lv-phase").offsetHeight); if (n === "en") { await l.screenshot({ path: "snaps/v63-touch.jpg", type: "jpeg", quality: 80 }); console.log("TOUCH", await t(l, "#lvTouch")); }
  await l.waitForFunction(() => !document.getElementById("lvOpt").hidden, null, { timeout: 45000 }).catch(() => console.log(n, "levels box never shown")); await l.waitForTimeout(800);
  console.log("LIVE", n, "|", await t(l, "#lvOpt"), "| top", await t(l, "#lvSysH"), "/", await t(l, "#lvMk"), "| touch", await t(l, "#lvTouch"), "| heights", h1, await l.evaluate(() => [document.getElementById("lvOpt").offsetHeight].join(" ")).catch((e) => e.message.slice(0, 60)));
  await l.screenshot({ path: `snaps/v63-${n}.jpg`, type: "jpeg", quality: 80 });
  if (n === "en") { await l.waitForFunction(() => document.getElementById("lvOpt").hidden, null, { timeout: 45000 }); console.log("phase comes back:", await l.isVisible(".lv-phase"), "same height:", await l.evaluate(() => document.querySelector(".lv-phase").offsetHeight)); }
  await l.close(); }
const p = await (await b.newContext({ viewport: { width: 393, height: 800 } })).newPage(); let dbt = 0; p.on("pageerror", (e) => errs.push("app " + e.message)); p.on("request", (q) => { if (/deribit/.test(q.url())) dbt++; }); await p.goto(url); await p.waitForTimeout(9000); console.log("APP opens, deribit calls (must be 0):", dbt, "| rule", await p.evaluate(() => a4Rule()));
console.log("errors:", errs.join(" | ") || "none"); await b.close(); console.log(execSync("node projects/options.mjs && cat docs/options-levels.json && node alerts/test.mjs | tail -1").toString());
