"""Put the Daily Market Grade (grade/grade-core.js + grade/grade-view.js) into the dashboard page.

First run adds the Grade tab, its markup, styles and wiring; later runs only refresh the two inlined files
between their markers, so after editing grade/*.js just run it again:
    python3 tools/add_grade.py docs/index.html
then copy docs/index.html to app/src/main/assets/index.html.
"""
import sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()
core = open("grade/grade-core.js", encoding="utf-8").read()
view = open("grade/grade-view.js", encoding="utf-8").read()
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
    <div class="card-title">Bitcoin Daily Market Grade <small>0–100 from 7 parts · decides which signals to take and at what size</small></div>
    <div class="gr-score" id="grScore"><div class="msg">Loading…</div></div>
    <div class="msg" id="grMsg"></div>
  </section>
  <section class="tv-card">
    <div class="card-title">Grade history <small>dashed lines = grade bands (80 / 60 / 40 / 20) · grey = BTC price</small></div>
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
open(p, "w", encoding="utf-8").write(s)
print("ok", len(s))
