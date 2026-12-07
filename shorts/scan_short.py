#!/usr/bin/env python3
"""Addis 4H — turn scan/scan.json (from shorts/scan.mjs) into a ~30 s "4H Scan" Short spec + its chart images.

usage: python3 shorts/scan_short.py scan.json OUT_DIR [--top 2] [--rows 5]
writes OUT_DIR/_work/SCAN-<SYMBOL>-chart.png and OUT_DIR/scan-spec.json, then build with
       python3 shorts/make_short.py OUT_DIR/scan-spec.json EMPTY_SNAPS_DIR OUT_DIR --voice --mood <mood from the spec>
Every number on screen and in the voice comes from scan.json. Wording is watchlist-only: the level the rule needs, never "buy now".
"""
import json, os, sys, datetime as dt

args = sys.argv[1:]
scan = json.load(open(args[0])); out = os.path.abspath(args[1])
TOP = int(args[args.index("--top") + 1]) if "--top" in args else 2
ROWS = int(args[args.index("--rows") + 1]) if "--rows" in args else 5
work = os.path.join(out, "_work"); os.makedirs(work, exist_ok=True)

SPOKEN = {"BTC": "Bitcoin", "ETH": "Ethereum", "SOL": "Solana", "BNB": "B N B", "XRP": "X R P", "DOGE": "Dogecoin", "ADA": "Cardano",
          "AVAX": "Avalanche", "LINK": "Chainlink", "ZEC": "Zcash", "GOLD": "Gold", "QQQ": "Q Q Q", "SPY": "S P Y", "NVDA": "Nvidia",
          "TSLA": "Tesla", "AAPL": "Apple", "MSFT": "Microsoft", "META": "Meta", "MSTR": "Strategy"}
CHECKS = [("breakout", "Breakout"), ("rays", "Trend lines"), ("volume", "Volume"), ("osc", "Oscillators")]

# ---------- numbers ----------
ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()
def words_int(n):
    n = int(n)
    if n < 20: return ONES[n]
    if n < 100: return TENS[n // 10] + ("-" + ONES[n % 10] if n % 10 else "")
    if n < 1000: return ONES[n // 100] + " hundred" + (" " + words_int(n % 100) if n % 100 else "")
    if n < 1_000_000: return words_int(n // 1000) + " thousand" + (" " + words_int(n % 1000) if n % 1000 else "")
    return words_int(n // 1_000_000) + " million" + (" " + words_int(n % 1_000_000) if n % 1_000_000 else "")
def say_num(x):
    """price as speech: 46,942 → forty-six thousand nine hundred; 153.02 → one hundred fifty-three; 61.53 → sixty-one point five"""
    x = abs(x)
    if x >= 10000: return words_int(round(x / 100) * 100)
    if x >= 100: return words_int(round(x))
    if x >= 10:
        r = round(x, 1); i, d = int(r), int(round((r - int(r)) * 10))
        return words_int(i) + (f" point {ONES[d]}" if d else "")
    r = round(x, 2); i, d = int(r), int(round((r - int(r)) * 100))
    return words_int(i) + (" point " + " ".join(ONES[int(c)] for c in f"{d:02d}") if d else "")
def say_pct(p): return say_num(round(abs(p), 1)) + " percent"
def fmt(x):
    a = abs(x)
    return f"{x:,.0f}" if a >= 1000 else f"{x:,.2f}" if a >= 1 else f"{x:.4f}"
def pct(p): return f"{'+' if p >= 0 else '−'}{abs(p):.1f}%"

# ---------- pick the rows ----------
S = {s["name"]: s for s in scan["symbols"]}
ranked = [S[n] for n in scan["top"] if n in S]
rows = ranked[:ROWS]
picks = ranked[:TOP]
if not picks: raise SystemExit("no symbol has a side to watch today (all below their average on buys-only markets?)")

def side_word(s): return "buy" if s["side"] > 0 else "sell"
def need_line(s):
    return f'needs a 4H close {"above" if s["side"] > 0 else "below"} <b>{fmt(s["level"])}</b> ({pct(s["levelDistPct"])})'
def dots(n): return "●" * n + "○" * (4 - n)

# ---------- charts (last 48 closed 4H candles + the breakout level) ----------
def chart(s):
    import matplotlib; matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    C = s["candles"]; fig = plt.figure(figsize=(13.75, 9.05), dpi=100); ax = fig.add_axes([0.02, 0.04, 0.86, 0.86])
    bg = "#0b1220"; fig.patch.set_facecolor(bg); ax.set_facecolor(bg)
    for i, (t, o, h, l, c) in enumerate(C):
        col = "#22c55e" if c >= o else "#ef4444"
        ax.plot([i, i], [l, h], color=col, lw=2.2, solid_capstyle="round")
        ax.add_patch(plt.Rectangle((i - 0.34, min(o, c)), 0.68, max(abs(c - o), (h - l) * 0.02), color=col))
    lv = s["level"]; ax.axhline(lv, color="#facc15", lw=3, ls=(0, (6, 4)))
    ax.text(len(C) - 0.5, lv, f' {"close above" if s["side"] > 0 else "close below"} {fmt(lv)} ', color="#0b1220", fontsize=22, fontweight="bold",
            va="bottom" if s["side"] > 0 else "top", ha="right", bbox=dict(boxstyle="round,pad=0.3", fc="#facc15", ec="none"))
    lo = min(min(x[3] for x in C), lv); hi = max(max(x[2] for x in C), lv); pad = (hi - lo) * 0.08
    ax.set_ylim(lo - pad, hi + pad); ax.set_xlim(-1, len(C))
    ax.yaxis.tick_right(); ax.tick_params(colors="#94a3b8", labelsize=18); ax.set_xticks([])
    for sp in ax.spines.values(): sp.set_visible(False)
    ax.grid(axis="y", color="#1e293b", lw=1)
    ax.set_title(f'{s["label"]} · 4H · last 8 days', color="#e2e8f0", fontsize=26, fontweight="bold", loc="left", pad=10)
    p = os.path.join(work, f'SCAN-{s["name"]}-chart.png'); fig.savefig(p, facecolor=bg); plt.close(fig)
for s in {x["name"]: x for x in rows + picks}.values(): chart(s)

# ---------- review of the past 24 hours ----------
lab = {s["name"]: s["label"] for s in scan["symbols"]}
rev_html, rev_voice = [], []
for s in sorted(scan["symbols"], key=lambda x: not x["live"]):   # live symbols first
    for e in s["events"]:
        if e["type"] == "signal":
            rev_html.append(f'{"🟢" if e["dir"] > 0 else "🔻"} {s["label"]} {"BUY" if e["dir"] > 0 else "SELL"} signal at {fmt(e["price"])}{" ⭐ A+" if e.get("aplus") else ""}{"" if s["live"] else " <span style=\"color:#94a3b8;font-size:30px;white-space:nowrap\">scan only</span>"}')
            rev_voice.append(f'{SPOKEN.get(s["label"], s["label"])} gave a {"buy" if e["dir"] > 0 else "sell"} signal')
        elif e["type"] == "exit":
            r = e.get("r") or 0
            rev_html.append(f'{"✅" if r > 0 else "🔴"} {s["label"]} stop hit · <b style="color:{"#4ade80" if r > 0 else "#f87171"}">{r:+.2f}R</b>{"" if s["live"] else " <span style=\"color:#94a3b8;font-size:30px;white-space:nowrap\">scan only</span>"}')
            rev_voice.append(f'{SPOKEN.get(s["label"], s["label"])} hit its stop, {"plus" if r >= 0 else "minus"} {say_num(abs(r))} R')
opens = [s for s in scan["symbols"] if s["position"] and s["live"]]
for s in opens:
    p = s["position"]
    rev_html.append(f'📒 {s["label"]} in a {"long" if p["dir"] > 0 else "short"} · {p["r"]:+.2f}R · stop {fmt(p["stop"])}')
pp = scan["paper"]
paper_line = f'Paper results since {dt.date.fromisoformat(scan["liveSince"]).strftime("%-d %b")}: <b>{pp["n"]}</b> closed trades · {pp["wins"]} win{"" if pp["wins"] == 1 else "s"} · <b style="color:{"#4ade80" if pp["total"] >= 0 else "#f87171"}">{pp["total"]:+.2f}R</b>'
if not rev_voice: rev_voice.append("No new signals in the past twenty-four hours")
review_voice = ". ".join(rev_voice[:2]) + f'. Paper results: {"plus" if pp["total"] >= 0 else "minus"} {say_num(abs(pp["total"]))} R.'

# hook lead: a live signal or stop-out of the past 24 h is the day's story when nothing is close to a signal
lead = ""
for s in scan["symbols"]:
    if not s["live"]: continue
    for e in s["events"]:
        if e["type"] == "exit" and not lead:
            lead = f'{s["label"]} {"long" if e["dir"] > 0 else "short"} closed <b style="color:{"#4ade80" if (e.get("r") or 0) >= 0 else "#f87171"}">{(e.get("r") or 0):+.2f}R</b>'
        if e["type"] == "signal":
            lead = f'{s["label"]} {"BUY" if e["dir"] > 0 else "SELL"} signal fired'

# ---------- spec ----------
gen = dt.datetime.fromisoformat(scan["generated"].replace("Z", "+00:00")) + dt.timedelta(hours=3)   # Addis Ababa
day, date = gen.strftime("%A").upper(), gen.strftime("%-d %b %Y").upper()
p1 = picks[0]
name = lambda s: SPOKEN.get(s["label"], s["label"])
coins = [s["chg24"] for s in scan["symbols"] if s["kind"] == "coin"]
avg = sum(coins) / len(coins) if coins else 0
mood = "bull" if avg > 1.5 else "bear" if avg < -1.5 else "neutral"

def pick_scene(s):
    ok = [lbl for k, lbl in CHECKS if s["checks"][k]]
    no = [lbl for k, lbl in CHECKS if not s["checks"][k]]
    tline = f'{s["trend"]["len"]}-day average: <b style="color:{"#4ade80" if s["side"] > 0 else "#f87171"}">{"above" if s["side"] > 0 else "below"}</b> → watching for {"BUYS" if s["side"] > 0 else "SELLS"}'
    chk = " ".join(f"✅ {x}" for x in ok) + (" " if ok and no else "") + " ".join(f"❌ {x}" for x in no)
    v_ok = (", ".join(ok[:-1]) + " and " + ok[-1] if len(ok) > 1 else ok[0]) if ok else ""
    voice = f'{name(s)}: {"" if not ok else v_ok + (" agree" if len(ok) > 1 else " agrees") + ". "}It needs a four H close {"above" if s["side"] > 0 else "below"} {say_num(s["level"])} for a {side_word(s)} signal.'
    return {"type": "asset", "pill": f'#{picks.index(s) + 1} · {s["label"]} · {s["n"]}/4{" ⭐ A+" if s["aplus"] else ""}', "pill_class": "grn" if s["side"] > 0 else "red",
            "price": "$" + fmt(s["price"]), "change": pct(s["chg24"]), "up": s["chg24"] >= 0,
            "sub_html": f'<span style="font-size:38px;line-height:1.35;display:block">{chk}<br>{tline}<br>{need_line(s)}</span>', "chart": f'SCAN-{s["name"]}',
            "src": f'Data: {"Binance" if s["kind"] != "stock" else "Yahoo Finance"} 4H · checks on the last closed candle{"" if s["live"] else " · scan only, not in the live alerts"}',
            "voice": voice}

spec = {
    "slug": gen.strftime("%A").lower() + "-" + gen.strftime("%Y-%m-%d") + "-scan", "day": day, "date": date,
    "hook": {"title_html": '4H <span class="y">SCAN</span>',
             "sub_html": (f'📒 {lead}<br>' if lead else "") + f'Closest to a signal: <b style="color:#fff">{p1["label"]} {p1["n"]}/4</b>' + ("" if lead else f' · watching for {"buys" if p1["side"] > 0 else "sells"}'),
             "chart": f'SCAN-{p1["name"]}', "voice": "Today's four H scan."},
    "scenes": [
        {"type": "scan", "pill": "📡 addis-4H Signals · scan", "pill_class": "blu", "title_html": 'Closest to a <span class="y">signal</span>',
         "rows": [{"name": s["label"], "dots": dots(s["n"]), "n": s["n"], "side": "▲ buys" if s["side"] > 0 else "▼ sells", "up": s["side"] > 0,
                   "note": f'{"above" if s["side"] > 0 else "below"} {fmt(s["level"])} ({pct(s["levelDistPct"])})'} for s in rows],
         "foot_html": "Breakout · Trend lines · Volume · Oscillators<br>on a closed 4H · side set by the 50-day average",
         "src": f'Scan of {len(scan["symbols"])} markets · {gen.strftime("%H:%M")} EAT · watchlist, not advice',
         "voice": f'Closest to a signal: {name(rows[0])}, {words_int(rows[0]["n"])} of four checks' + (f', then {name(rows[1])} and {name(rows[2])}.' if len(rows) > 2 else ".")},
        *[pick_scene(s) for s in picks],
        {"type": "text", "pill": "📒 Past 24 hours · honest results", "pill_class": "amb", "title_html": 'Yesterday\'s <span class="y">signals</span>',
         "body_html": ("<br>".join(rev_html[:4]) if rev_html else "No new signals or exits<br>in the past 24 hours") + f'<br><br><span style="font-size:40px">{paper_line}</span>',
         "src": "Live symbols: BTC, ETH, ZEC, gold · same rule as the Live page and alerts", "voice": review_voice},
    ],
    "cta": {"line": "Every signal tracked honestly —<br>wins and losses"},
    "thumb": {"title_html": '4H <span class="y">SCAN</span>', "sub_html": f'Closest to a signal:<br>{" · ".join(f"{s["label"]} {s["n"]}/4" for s in picks)}',
              "chart_top": f'SCAN-{p1["name"]}', "tag_top": f'{p1["label"]} {p1["n"]}/4 {"▲" if p1["side"] > 0 else "▼"}', "tag_top_class": "grn" if p1["side"] > 0 else "red",
              "chart_bottom": f'SCAN-{picks[-1]["name"]}', "tag_bottom": f'{picks[-1]["label"]} {picks[-1]["n"]}/4 {"▲" if picks[-1]["side"] > 0 else "▼"}',
              "tag_bottom_class": "grn" if picks[-1]["side"] > 0 else "red",
              "cover_title_html": '4H<br><span class="y">SCAN</span>', "cover_sub_html": f'{p1["label"]} {p1["n"]}/4 · closest to a signal',
              "cover_line": " · ".join(f'{s["label"]} {s["n"]}/4' for s in rows[:4])},
    "mood": mood,
}
json.dump(spec, open(os.path.join(out, "scan-spec.json"), "w"), ensure_ascii=False, indent=1)
print(f'spec → {os.path.join(out, "scan-spec.json")} · mood {mood} · top: ' + ", ".join(f'{s["label"]} {s["n"]}/4' for s in rows))
