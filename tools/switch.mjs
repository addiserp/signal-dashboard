// node tools/switch.mjs normal|reverse|second — the master switch: adds a period to docs/strategy.json (nothing happens if that signal is already on)
import { readFileSync, writeFileSync } from "node:fs";
const file = process.env.SWITCH_FILE || "docs/strategy.json", to = process.argv[2];
if (!["normal", "reverse", "second"].includes(to)) { console.error("use: normal, reverse or second"); process.exit(1); }
const j = JSON.parse(readFileSync(file, "utf8")), now = Date.now();
if (j.periods[j.periods.length - 1].rule === to) { console.log(`${to} is already on`); process.exit(0); }
j.periods = j.periods.filter((p) => Date.parse(p.since) <= now);                    // a period that never started doesn't count
if (j.periods[j.periods.length - 1].rule !== to) j.periods.push({ rule: to, since: new Date(Math.floor(now / 1000) * 1000).toISOString().replace(".000", "") });
writeFileSync(file, `{\n "note": ${JSON.stringify(j.note)},\n "periods": [\n${j.periods.map((p) => `  { "rule": "${p.rule}", "since": "${p.since}" }`).join(",\n")}\n ]\n}\n`);
console.log(`${to} is on from now; new trades count from the next close`);
