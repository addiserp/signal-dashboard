"""Put the Daily Market Grade (grade/grade-core.js + grade/grade-view.js) into the dashboard page.

First run adds the Grade tab, its markup, styles and wiring; later runs only refresh the two inlined files
between their markers, so after editing grade/*.js just run it again:
    python3 tools/add_grade.py docs/index.html
then copy docs/index.html to app/src/main/assets/index.html.
"""
import os, sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()
core = open("grade/grade-core.js", encoding="utf-8").read()
view = open("grade/grade-view.js", encoding="utf-8").read()
import json as _json
LIVE_JS = open("grade/live-grade.js", encoding="utf-8").read()
LIVE_CSS = open("grade/live-grade.css", encoding="utf-8").read()
LIVE_KEYS = _json.load(open("grade/live-grade.json", encoding="utf-8"))
A, B = "/* ==== grade/grade-core.js + grade/grade-view.js (tools/add_grade.py) ==== */", "/* ==== end grade ==== */"

def rep(a, b):
    global s
    assert s.count(a) == 1, ("anchor not unique", a[:70], s.count(a))
    s = s.replace(a, b)

code = A + "\n" + core + "\n" + view + B
if A in s:
    i, j = s.index(A), s.index(B) + len(B)
    s = s[:i] + code + s[j:]
else:
    rep('        <button data-view="bt"><span class="lg">Backtest</span><span class="sm">Test</span></button>\n',
        '        <button data-view="bt"><span class="lg">Backtest</span><span class="sm">Test</span></button>\n'
        '        <button data-view="grade"><span class="lg">Market grade</span><span class="sm">Grade</span></button>\n')
    rep('<div id="signalsView">', '''<div id="gradeView" hidden>
  <section class="tv-card">
    <div class="card-title">Bitcoin Daily Market Grade <small>direction grade filters our signals · bottom score shows how washed out the market is</small></div>
    <div class="gr-score" id="grScore"><div class="msg">Loading…</div></div>
    <div class="msg" id="grMsg"></div>
  </section>
  <section class="tv-card">
    <div class="card-title">Grade history <small>blue = direction grade (dashed lines = bands 80 / 60 / 40 / 20) · purple = bottom score · grey = BTC price</small></div>
    <div id="grChart"></div>
    <div class="msg" id="grChartEmpty" hidden>History appears after the "Daily Market Grade data" GitHub workflow has run once.</div>
  </section>
  <section class="tv-card">
    <div class="card-title">How today's grade adds up <small>tap a part to see its point rules</small></div>
    <div id="grParts"></div>
  </section>
  <section class="tv-card">
    <div class="card-title">Grade bands</div>
    <table class="tt gr-bands"><thead><tr><th>Score</th><th>Grade</th><th>Use for our signals</th></tr></thead><tbody>
      <tr><td>81–100</td><td><span class="gr-letter" style="background:#16a34a">A</span> Strong bullish</td><td>Take longs at full size; ignore short signals</td></tr>
      <tr><td>61–80</td><td><span class="gr-letter" style="background:#4ade80">B</span> Bullish</td><td>Take longs; shorts only at reduced size</td></tr>
      <tr><td>41–60</td><td><span class="gr-letter" style="background:#94a3b8">C</span> Neutral</td><td>Both sides at half size; prefer range trades</td></tr>
      <tr><td>21–40</td><td><span class="gr-letter" style="background:#f59e0b">D</span> Bearish</td><td>Shorts favoured; longs only if the grade rose 15+ points in 7 days</td></tr>
      <tr><td>0–20</td><td><span class="gr-letter" style="background:#ef4444">F</span> Strong bearish</td><td>Shorts only; no new longs</td></tr>
    </tbody></table>
    <div class="msg" id="grSrc"></div>
  </section>
</div>

<div id="signalsView">''')
    rep("  /* ---------- phones ---------- */", """  /* ---------- market grade ---------- */
  #gradeView{display:flex;flex-direction:column;gap:12px;padding:12px var(--gutter);max-width:1100px;margin:0 auto}
  #gradeView[hidden]{display:none}
  .gr-score{display:flex;gap:22px;align-items:center;padding:16px 18px;flex-wrap:wrap}
  .gr-ring{--p:0;--c:#4c8dff;width:124px;height:124px;border-radius:50%;flex:0 0 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;
    background:radial-gradient(closest-side,var(--panel) 78%,transparent 79% 100%),conic-gradient(var(--c) calc(var(--p)*1%),#262d3a 0)}
  .gr-ring b{font-size:40px;line-height:1;font-variant-numeric:tabular-nums}
  .gr-ring small{color:var(--muted);font-size:12px}
  .gr-head{flex:1;min-width:240px;display:flex;flex-direction:column;gap:8px}
  .gr-letter{display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:26px;border-radius:7px;color:#0e1117;font-weight:900}
  .gr-label{font-size:20px;font-weight:700;vertical-align:middle}
  .gr-use{font-size:14px}
  .gr-meta{display:flex;flex-wrap:wrap;gap:6px 18px;color:var(--muted);font-size:12px}
  .gr-meta b{color:var(--text)} .gr-meta b.up{color:#22c55e} .gr-meta b.down{color:#ef4444}
  .gr-warn{font-size:12px;color:#f59e0b}
  #grChart{height:300px;position:relative}
  .gr-tbl td.r,.gr-tbl th.r{text-align:right}
  .gr-tbl tbody.gr-part{cursor:pointer}
  .gr-prow td{border-bottom:1px solid var(--line)}
  .gr-caret{display:inline-block;transition:transform .15s;color:var(--muted)}
  .gr-part.open .gr-caret{transform:rotate(90deg)}
  .gr-items{display:none} .gr-part.open .gr-items{display:table-row}
  .gr-items>td{padding:0 0 6px 26px !important;background:rgba(255,255,255,.015)}
  .gr-sub{width:100%;border-collapse:collapse;font-size:12px}
  .gr-sub td{padding:5px 10px 5px 0;border-bottom:1px dashed var(--line);color:var(--muted)}
  .gr-sub td.r{text-align:right;color:var(--text);white-space:nowrap}
  .gr-nd{font-size:10px;padding:1px 6px;border-radius:999px;border:1px solid #f59e0b;color:#f59e0b;margin-left:4px}
  .gr-bar{display:inline-block;width:120px;height:8px;border-radius:4px;background:#262d3a;vertical-align:middle;overflow:hidden;margin-right:8px}
  .gr-bar i{display:block;height:100%}
  .gr-ps{font-variant-numeric:tabular-nums}
  .gr-tbl tfoot td{border-top:1px solid var(--line)}
  .gr-bands td{cursor:default}
  @media (max-width:760px){ .views{min-width:0;overflow-x:auto;scrollbar-width:none} .views button{padding:4px 7px;font-size:12.5px;flex:0 0 auto} .gr-bar{width:64px} .gr-ring{width:100px;height:100px} .gr-ring b{font-size:32px} #grChart{height:240px} }
  @media (max-width:430px){ .quick .pill{display:none} }

  /* ---------- phones ---------- */""")
    rep('''  if (view === "bt") { stamp(); left = REFRESH_SEC; return; }   // backtests only run when you tap Run''',
        '''  if (view === "bt") { stamp(); left = REFRESH_SEC; return; }   // backtests only run when you tap Run
  if (view === "grade") { grLoad(); stamp(); left = REFRESH_SEC; return; }''')
    rep('''  document.getElementById("btView").hidden = v !== "bt";''',
        '''  document.getElementById("btView").hidden = v !== "bt";
  document.getElementById("gradeView").hidden = v !== "grade";''')
    rep('''  if (v === "bt") { btBuildChips(); btShowSaved(); }''',
        '''  if (v === "bt") { btBuildChips(); btShowSaved(); }
  else if (v === "grade") grLoad();''')
    rep('document.querySelectorAll("#views button").forEach((b) => b.onclick = () => setView(b.dataset.view));',
        code + '\n\ndocument.querySelectorAll("#views button").forEach((b) => b.onclick = () => setView(b.dataset.view));')

# ---------- v3 (direction grade + bottom score + crash brake): text and styles for pages built earlier ----------
if ".gr-bot{" not in s:
    s = s.replace("Bitcoin Daily Market Grade <small>0–100 from 7 parts · decides which signals to take and at what size</small>",
                  "Bitcoin Daily Market Grade <small>direction grade filters our signals · bottom score shows how washed out the market is</small>")
    s = s.replace("dashed lines = grade bands (80 / 60 / 40 / 20) · grey = BTC price", "blue = direction grade (dashed lines = bands 80 / 60 / 40 / 20) · purple = bottom score · grey = BTC price")
    rep("  #grChart{height:300px;position:relative}\n", """  #grChart{height:300px;position:relative}
  .gr-ring.sm{width:92px;height:92px} .gr-ring.sm b{font-size:28px}
  .gr-bot{display:flex;gap:12px;align-items:center;flex:0 1 300px;min-width:240px;padding:10px 12px;border:1px solid var(--line);border-radius:12px}
  .gr-bot b{display:block;font-size:15px;color:#c4b5fd} .gr-bot span{font-size:12px;color:var(--muted)}
  .gr-brake{font-size:13px;font-weight:700;color:#fecaca;background:rgba(239,68,68,.14);border:1px solid #ef4444;border-radius:8px;padding:6px 10px}
  .gr-rev{font-size:13px;font-weight:700;color:#bbf7d0;background:rgba(34,197,94,.12);border:1px solid #22c55e;border-radius:8px;padding:6px 10px}
  .gr-grp td{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);padding-top:14px !important;border-bottom:1px solid var(--line)}
  .gr-tot td{border-bottom:1px solid var(--line);background:rgba(255,255,255,.02)}
""")

LA, LB = "  /* ==== grade/live-grade.js ==== */", "  /* ==== end live grade ==== */"
# ---------- live screen (?live=1): compact grade panel + ticker line, in the 4 live languages ----------
if 'id="lvGrade"' not in s:
    import re
    rep('<span class="lv-price" id="lvPrice">—</span><span id="lvChg"></span>',
        '<span class="lv-price" id="lvPrice">—</span><span id="lvChg"></span><span class="lv-gchip" id="lvGrade"></span>')
    rep("  .lv-phase{flex:none}\n", "  .lv-phase{flex:none}\n" + LIVE_CSS)
    starts = [m.start() for m in re.finditer(r"\n      phaseH: ", s)]
    assert len(starts) == 4, len(starts)
    for lang, pos in reversed(list(zip(["en", "am", "ar", "om"], starts))):
        s = s[:pos] + "\n      " + LIVE_KEYS[lang] + s[pos:]
    rep("  // every 5 minutes: check the whole rotation for new signals\n", LA + "\n" + LIVE_JS + LB + "\n\n  // every 5 minutes: check the whole rotation for new signals\n")
    rep("    if (Date.now() - lastScan > 5 * 60e3) scanAll();\n",
        "    if (Date.now() - lastScan > 5 * 60e3) scanAll();\n    if (Date.now() - lvGradeAt > 5 * 60e3) lvGrade();\n")
    rep('T("mqLiq", { a: lq(above), b: lq(below) }), others.length', 'T("mqLiq", { a: lq(above), b: lq(below) }), lvGradeMq, others.length')


# live grade code between markers: refreshed on every run (pages built before the markers get them here)
LA, LB = "  /* ==== grade/live-grade.js ==== */", "  /* ==== end live grade ==== */"
if 'id="lvGrade"' in s:
    if LA not in s:
        old = open("/tmp/old-live.js", encoding="utf-8").read() if os.path.exists("/tmp/old-live.js") else None
        assert old and s.count(old) == 1, "old live grade block not found; rebuild from a clean page"
        s = s.replace(old, LA + "\n" + LIVE_JS + LB + "\n")
    else:
        i, j = s.index(LA), s.index(LB) + len(LB)
        s = s[:i] + LA + "\n" + LIVE_JS + LB + s[j:]
    if "min-width:16vh" not in s:
        rep("  .lv-gchip:empty{display:none}\n", "  .lv-gchip:empty{display:none}\n  .lv-right{flex:0 1 auto;min-width:16vh} #lvNext{overflow:hidden;text-overflow:ellipsis} #lvClock{white-space:nowrap}\n")
    if ".lv-gchip.brk .gk" not in s:
        rep("  .lv-gchip:empty{display:none}\n", "  .lv-gchip:empty{display:none}\n  .lv-gchip.brk .gk,.lv-gchip.brk .g7,.lv-gchip.brk .gn{display:none}\n")
    if ".lv-gchip .gbrk{" not in s:
        rep("  .lv-gchip:empty{display:none}\n", "  .lv-gchip:empty{display:none}\n  .lv-gchip .gbrk{color:#fff;background:#dc2626;border-radius:.5vh;padding:.2vh .8vh;font-size:1.5vh;font-weight:900;letter-spacing:.04em}\n")
    import re as _re
    if "mqBrake:" not in s:
        # replace each language's grade key line (in order en, am, ar, om)
        starts = [m.start() for m in _re.finditer(r"\n      gradeShort: ", s)]
        assert len(starts) == 4
        for lang, pos in reversed(list(zip(["en", "am", "ar", "om"], starts))):
            end = s.index("\n", pos + 1)
            s = s[:pos] + "\n      " + LIVE_KEYS[lang] + s[end:]

open(p, "w", encoding="utf-8").write(s)
print("ok", len(s))
