"""Build bg.html (the phone's hourly background check) from index.html.

bg.html contains only the signal engines + the addis-4H rule (a4Run) — no charts, no widgets — so the Android
app can run it in a hidden WebView every hour. It reads the chosen symbols from localStorage ("tvdash.notifySyms"),
checks the last closed 4H candle of each, and reports new signals to the app (window.AndroidBg.done(json)).
Usage: python3 tools/make_bg.py docs/index.html docs/bg.html
"""
import sys, re
src, dst = sys.argv[1], sys.argv[2]
s = open(src, encoding="utf-8").read()

def module(name):
    end = s.index(f"else root.{name} = api;")
    start = s.rindex("(function (root) {", 0, end)
    stop = s.index("\n", s.index("})(", end)) + 1
    return s[start:stop]

def block(start_marker, end_marker):
    a = s.index(start_marker)
    b = s.index(end_marker, a) + len(end_marker)
    return s[a:b]

engines = "\n".join(module(n) for n in ["TrendEngine", "StructureEngine", "SMC", "DonchianCore", "DonchianFilters"])
rule = block("const A4_TREND200 = ", "  r.X = X;\n  return r;\n}")
loader = block("function tlUrls(s, interval) {", '  throw lastErr || new Error("no data");\n}')

page = f"""<!doctype html>
<html><head><meta charset="utf-8"><title>Addis 4H background check</title></head>
<body>
<script>
"use strict";
{engines}
// ---- the addis-4H rule, copied from index.html ----
{rule}
// ---- candle download, copied from index.html ----
{loader}
// ---- hourly check ----
function load(key, fallback) {{ try {{ const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }} catch (e) {{ return fallback; }} }}
function save(key, val) {{ try {{ localStorage.setItem(key, JSON.stringify(val)); }} catch (e) {{}} }}
const fmt = (x) => x >= 1000 ? x.toLocaleString("en-US", {{ maximumFractionDigits: 0 }}) : x >= 1 ? x.toFixed(2) : x.toPrecision(4);
async function bgCheck() {{
  const syms = load("tvdash.notifySyms", []) || [];
  const sent = load("tvdash.notified", {{}}) || {{}};
  const now = Date.now() / 1000, notes = [], log = [], book = [];
  const risk = +load("tvdash.ccRisk", 1) || 1, max = +load("tvdash.ccMax", 2) || 2, inHours = a4InHours(load("tvdash.hours", null));
  for (const s of syms) {{
    try {{
      const c = (await tlFetch(a4Src(s), "4h")).filter((x) => x.t + 14400 <= now);
      const d = (await tlFetch(a4Src(s), "1d")).filter((x) => x.t + 86400 <= now);
      if (c.length < 240 || d.length < 40) {{ log.push(s.name + ": not enough candles"); continue; }}
      const r = a4Run(c, d, s.sym);
      const open = r.gold ? null : a4OpenRisk(r, risk);
      if (open) book.push([s.name, open]);
      const ev = r.pending ? r.events.filter((e) => e.type === "signal").pop() : null;
      log.push(s.name + ": " + (ev ? "SIGNAL" : r.position ? "in a trade" : "waiting"));
      if (!ev || now - (ev.t + 14400) > 8 * 3600) continue;            // only fresh signals (closed in the last 8 hours)
      const key = s.sym + "|" + ev.t + "|" + ev.dir;
      if (sent[key]) continue;
      if (!inHours) {{ log.push(s.name + ": waits for your trading hours"); continue; }}      // told at the first check inside them
      const old = (now - ev.t - 14400) / 3600;
      sent[key] = now;
      const side = ev.dir > 0 ? "BUY" : "SELL";
      notes.push({{
        id: key,
        title: (ev.aplus ? "⭐ A+ " : ev.dir > 0 ? "🟢 " : "🔻 ") + s.name + " — " + side + (ev.aplus ? " setup" : " signal"),
        body: (ev.checks && ev.checks.gap ? "💪 Strong push (the breakout left a gap). " : "") + "4H close " + fmt(ev.price) + " · stop " + fmt(ev.stop) + " (2×ATR) · Breakout + Trend lines + Volume + Oscillators agree" + (ev.aplus ? " + 1D structure" : "") + "." + (ev.dir < 0 ? " Sells: half size." : "") + (old > 1.5 ? " This signal is " + Math.round(old) + " h old: skip it if price has moved far." : ""),
      }});
    }} catch (e) {{ log.push(s.name + ": " + e.message); }}
  }}
  // total open risk of the chosen symbols, now that all of them are known
  const total = book.reduce((a, [, b]) => a + b.pct, 0);
  for (const n of notes) n.body += (total > max + 1e-9 ? " 🚨 Total open risk " + +total.toFixed(2) + "% is over your " + max + "% limit (" + book.map(([m, b]) => m + " " + (b.dir > 0 ? "long" : "short")).join(", ") + ")." : "") + " Not financial advice.";
  for (const [k, t] of Object.entries(sent)) if (t < now - 30 * 86400) delete sent[k];
  save("tvdash.notified", sent);
  save("tvdash.notifyLast", {{ at: now, log }});
  return {{ notes, log }};
}}
bgCheck().then((res) => {{
  window.__bgResult = res;
  if (window.AndroidBg) window.AndroidBg.postMessage(JSON.stringify(res));
}}).catch((e) => {{
  window.__bgResult = {{ notes: [], log: ["error: " + e.message] }};
  if (window.AndroidBg) window.AndroidBg.postMessage(JSON.stringify(window.__bgResult));
}});
</script>
</body></html>
"""
open(dst, "w", encoding="utf-8").write(page)
print("bg page", dst, len(page), "bytes")
