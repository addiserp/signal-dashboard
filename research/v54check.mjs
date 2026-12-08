// live screen layout check at 1920x1080: VIX one-line quote, paper results rows
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
mkdirSync("snaps", { recursive: true });
const b = await chromium.launch({ channel: "chrome" });
const errs = [];
const p = await (await b.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
p.on("pageerror", (e) => errs.push(e.message));
await p.goto("file://" + resolve("docs/index.html") + "?live=1&since=2026-11-28");
await p.waitForTimeout(60000);
const box = (q) => p.evaluate((q) => { const e = document.querySelector(q); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }, q);
console.log("vix", await box(".lv-vix"), "vix iframe", await box("#lvVix iframe"), "score", await box(".lv-score"), "ana", await box(".lv-ana"));
console.log("score:", (await p.textContent("#lvScore")).replace(/\s+/g, " ").slice(0, 400));
await p.screenshot({ path: "snaps/v54-live.jpg", type: "jpeg", quality: 85 });
await p.screenshot({ path: "snaps/v54-side.jpg", type: "jpeg", quality: 90, clip: { x: 0, y: 60, width: 520, height: 1020 } });
console.log("errors:", errs.length ? errs.join(" | ") : "none");
await b.close();
