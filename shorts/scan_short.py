#!/usr/bin/env python3
"""Addis 4H — turn scan/scan.json (from shorts/scan.mjs) into a ~30 s "4H Scan" Short spec + its chart images.

usage: python3 shorts/scan_short.py scan.json OUT_DIR [--top 3] [--rows 5]
writes OUT_DIR/_work/SCAN-<SYMBOL>-chart.png, OUT_DIR/scan-spec-en.json and OUT_DIR/scan-spec-am.json (Amharic: lang "am",
voice lines with Amharic number words for the MMS voice), then build with
       python3 shorts/make_short.py OUT_DIR/scan-spec-en.json EMPTY_DIR OUT_DIR --voice --mood <mood>
       python3 shorts/make_short.py OUT_DIR/scan-spec-am.json EMPTY_DIR OUT_DIR --voice-dir VOICE_DIR --mood <mood>
Every number on screen and in the voice comes from scan.json. Wording is watchlist-only: the level the rule needs, never "buy now".
"""
import json, os, sys, datetime as dt

args = sys.argv[1:]
scan = json.load(open(args[0])); out = os.path.abspath(args[1])
TOP = int(args[args.index("--top") + 1]) if "--top" in args else 3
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

# ---------- Amharic numbers and names (for the MMS voice) ----------
A1 = ["", "አንድ", "ሁለት", "ሦስት", "አራት", "አምስት", "ስድስት", "ሰባት", "ስምንት", "ዘጠኝ"]
A10 = ["", "አሥር", "ሃያ", "ሠላሳ", "አርባ", "ሃምሳ", "ስልሳ", "ሰባ", "ሰማንያ", "ዘጠና"]
def am_int(n):
    n = int(n)
    if n == 0: return "ዜሮ"
    if n < 10: return A1[n]
    if n < 20: return "አሥራ " + A1[n - 10] if n > 10 else "አሥር"
    if n < 100: return A10[n // 10] + (" " + A1[n % 10] if n % 10 else "")
    if n < 1000: return (A1[n // 100] + " " if n >= 200 else "") + "መቶ" + (" " + am_int(n % 100) if n % 100 else "")
    if n < 1_000_000: return am_int(n // 1000) + " ሺህ" + (" " + am_int(n % 1000) if n % 1000 else "")
    return am_int(n // 1_000_000) + " ሚሊዮን" + (" " + am_int(n % 1_000_000) if n % 1_000_000 else "")
def am_num(x):
    x = abs(x)
    if x >= 10000: return am_int(round(x / 100) * 100)
    if x >= 100: return am_int(round(x))
    if x >= 10:
        r = round(x, 1); i, d = int(r), int(round((r - int(r)) * 10))
        return am_int(i) + (f" ነጥብ {am_int(d)}" if d else "")
    r = round(x, 2); i, d = int(r), int(round((r - int(r)) * 100))
    return am_int(i) + (" ነጥብ " + " ".join(am_int(int(c)) for c in f"{d:02d}") if d else "")
SPOKEN_AM = {"BTC": "ቢትኮይን", "ETH": "ኢቴሪየም", "SOL": "ሶላና", "BNB": "ቢ ኤን ቢ", "XRP": "ኤክስ አር ፒ", "DOGE": "ዶጅኮይን", "ADA": "ካርዳኖ",
             "AVAX": "አቫላንች", "LINK": "ቼይንሊንክ", "ZEC": "ዚካሽ", "GOLD": "ወርቅ", "QQQ": "ኪው ኪው ኪው", "SPY": "ኤስ ፒ ዋይ", "NVDA": "ኢንቪዲያ",
             "TSLA": "ቴስላ", "AAPL": "አፕል", "MSFT": "ማይክሮሶፍት", "META": "ሜታ", "MSTR": "ስትራቴጂ"}
CHECK_AM = {"Breakout": "ብሬክአውት", "Trend lines": "ትሬንድ ላይንስ", "Volume": "ቮሊዩም", "Oscillators": "ኦሲሌተርስ"}
DAY_AM = {"Monday": "ሰኞ", "Tuesday": "ማክሰኞ", "Wednesday": "ረቡዕ", "Thursday": "ሐሙስ", "Friday": "ዓርብ", "Saturday": "ቅዳሜ", "Sunday": "እሑድ"}
MON_AM = ["ጃንዋሪ", "ፌብሩዋሪ", "ማርች", "ኤፕሪል", "ሜይ", "ጁን", "ጁላይ", "ኦገስት", "ሴፕቴምበር", "ኦክቶበር", "ኖቬምበር", "ዲሴምበር"]
def am_list(xs): return "፣ ".join(xs[:-1]) + " እና " + xs[-1] if len(xs) > 1 else xs[0]

gen = dt.datetime.fromisoformat(scan["generated"].replace("Z", "+00:00")) + dt.timedelta(hours=3)   # Addis Ababa
since = dt.date.fromisoformat(scan["liveSince"])
coins = [s["chg24"] for s in scan["symbols"] if s["kind"] == "coin"]
avg = sum(coins) / len(coins) if coins else 0
mood = "bull" if avg > 1.5 else "bear" if avg < -1.5 else "neutral"
crypto_only = not any(s["kind"] in ("stock", "gold") for s in scan["symbols"])
pp = scan["paper"]
G, RD, GR = "#4ade80", "#f87171", "#94a3b8"
col = lambda v: G if v >= 0 else RD

def build(L):
    am = L == "am"
    nm = (lambda s: SPOKEN_AM.get(s["label"], s["label"])) if am else (lambda s: SPOKEN.get(s["label"], s["label"]))
    num = am_num if am else say_num
    only_tag = f' <span style="color:{GR};font-size:30px;white-space:nowrap">{"ስካን ብቻ" if am else "scan only"}</span>'
    # review of the past 24 hours (live symbols first)
    rev_html, rev_voice, lead = [], [], ""
    for s in sorted(scan["symbols"], key=lambda x: not x["live"]):
        for e in s["events"]:
            tag = "" if s["live"] else only_tag
            if e["type"] == "signal":
                rev_html.append(f'{"🟢" if e["dir"] > 0 else "🔻"} {s["label"]} {"BUY" if e["dir"] > 0 else "SELL"} {"ሲግናል በ" if am else "signal at "}{fmt(e["price"])}{" ⭐ A+" if e.get("aplus") else ""}{tag}')
                rev_voice.append(f'{nm(s)} {"የመግዛት" if e["dir"] > 0 else "የመሸጥ"} ሲግናል ሰጥቷል' if am else f'{nm(s)} gave a {"buy" if e["dir"] > 0 else "sell"} signal')
                if s["live"]: lead = f'{"የ" + s["label"] + " " if am else s["label"] + " "}{"BUY" if e["dir"] > 0 else "SELL"} {"ሲግናል ተሰጠ" if am else "signal fired"}'
            elif e["type"] == "exit":
                r = e.get("r") or 0
                rev_html.append(f'{"✅" if r > 0 else "🔴"} {s["label"]} {"ስቶፕ ተመታ" if am else "stop hit"} · <b style="color:{col(r)}">{r:+.2f}R</b>{tag}')
                rev_voice.append(f'{nm(s)} ስቶፑን መትቷል፤ {"ፕላስ" if r >= 0 else "ማይነስ"} {num(abs(r))} አር' if am else f'{nm(s)} hit its stop, {"plus" if r >= 0 else "minus"} {num(abs(r))} R')
                if s["live"] and not lead:
                    side = ("ሎንግ" if e["dir"] > 0 else "ሾርት") if am else ("long" if e["dir"] > 0 else "short")
                    lead = (f'የ{s["label"]} {side} ተዘጋ' if am else f'{s["label"]} {side} closed') + f' <b style="color:{col(r)}">{r:+.2f}R</b>'
    for s in scan["symbols"]:
        p = s["position"]
        if p and s["live"]:
            rev_html.append(f'📒 {s["label"]} {(("ሎንግ" if p["dir"] > 0 else "ሾርት") + " ላይ") if am else ("in a " + ("long" if p["dir"] > 0 else "short"))} · {p["r"]:+.2f}R · {"ስቶፕ" if am else "stop"} {fmt(p["stop"])}')
    paper_line = (f'ከ{since.day} {MON_AM[since.month - 1]} ጀምሮ የወረቀት ውጤት: <b>{pp["n"]}</b> ንግዶች · {pp["wins"]} ትርፍ · ' if am else
                  f'Paper results since {since.strftime("%-d %b")}: <b>{pp["n"]}</b> closed trades · {pp["wins"]} win{"" if pp["wins"] == 1 else "s"} · ') + f'<b style="color:{col(pp["total"])}">{pp["total"]:+.2f}R</b>'
    if not rev_voice: rev_voice.append("ባለፉት ሃያ አራት ሰዓታት አዲስ ሲግናል የለም" if am else "No new signals in the past twenty-four hours")
    review_voice = ("። ".join(rev_voice[:2]) + f'። የወረቀት ውጤት፦ {"ፕላስ" if pp["total"] >= 0 else "ማይነስ"} {num(abs(pp["total"]))} አር።') if am else \
                   (". ".join(rev_voice[:2]) + f'. Paper results: {"plus" if pp["total"] >= 0 else "minus"} {num(abs(pp["total"]))} R.')

    def need(s):
        if am: return f'4H ሻማ ከ<b>{fmt(s["level"])}</b> {"በላይ" if s["side"] > 0 else "በታች"} መዝጋት አለበት ({pct(s["levelDistPct"])})'
        return need_line(s)
    def pick_scene(s, i):
        ok = [lbl for k, lbl in CHECKS if s["checks"][k]]; no = [lbl for k, lbl in CHECKS if not s["checks"][k]]
        tline = (f'{s["trend"]["len"]}-ቀን አማካይ: <b style="color:{col(s["side"])}">{"በላይ" if s["side"] > 0 else "በታች"}</b> → {"BUY" if s["side"] > 0 else "SELL"} ይጠበቃል' if am else
                 f'{s["trend"]["len"]}-day average: <b style="color:{col(s["side"])}">{"above" if s["side"] > 0 else "below"}</b> → watching for {"BUYS" if s["side"] > 0 else "SELLS"}')
        chk = " ".join(f"✅ {x}" for x in ok) + (" " if ok and no else "") + " ".join(f"❌ {x}" for x in no)
        if am:
            v_ok = (am_list([CHECK_AM[x] for x in ok]) + (" ተስማምተዋል። " if len(ok) > 1 else " ተስማምቷል። ")) if ok else ""
            voice = f'{nm(s)}፦ {v_ok}ለ{"መግዛት" if s["side"] > 0 else "መሸጥ"} ሲግናል የፎር ኤች ሻማ ከ{num(s["level"])} {"በላይ" if s["side"] > 0 else "በታች"} መዝጋት አለበት።'
        else:
            v_ok = (", ".join(ok[:-1]) + " and " + ok[-1] if len(ok) > 1 else ok[0]) if ok else ""
            voice = f'{nm(s)}: {"" if not ok else v_ok + (" agree" if len(ok) > 1 else " agrees") + ". "}It needs a four H close {"above" if s["side"] > 0 else "below"} {num(s["level"])} for a {side_word(s)} signal.'
        data = "Binance" if s["kind"] != "stock" else "Yahoo Finance"
        src = (f'ዳታ: {data} 4H · በመጨረሻው የተዘጋ ሻማ' + ("" if s["live"] else " · ስካን ብቻ (በቀጥታ ሲግናል ውስጥ የለም)")) if am else \
              (f'Data: {data} 4H · checks on the last closed candle' + ("" if s["live"] else " · scan only, not in the live alerts"))
        return {"type": "asset", "pill": f'#{i + 1} · {s["label"]} · {s["n"]}/4{" ⭐ A+" if s["aplus"] else ""}', "pill_class": "grn" if s["side"] > 0 else "red",
                "price": "$" + fmt(s["price"]), "change": pct(s["chg24"]), "up": s["chg24"] >= 0,
                "sub_html": f'<span style="font-size:38px;line-height:1.35;display:block">{chk}<br>{tline}<br>{need(s)}</span>', "chart": f'SCAN-{s["name"]}', "src": src, "voice": voice}

    p1 = picks[0]
    near = "ለሲግናል የቀረበ" if am else "Closest to a signal"
    watch = (f'{"BUY" if p1["side"] > 0 else "SELL"} ይጠበቃል') if am else f'watching for {"buys" if p1["side"] > 0 else "sells"}'
    if am:
        tv = f'ለሲግናል የቀረበው {nm(rows[0])} ነው፤ ከአራት ፍተሻ {am_int(rows[0]["n"])}።' + (f' ቀጥሎ {nm(rows[1])} እና {nm(rows[2])}።' if len(rows) > 2 else "")
    else:
        tv = f'Closest to a signal: {nm(rows[0])}, {words_int(rows[0]["n"])} of four checks' + (f', then {nm(rows[1])} and {nm(rows[2])}.' if len(rows) > 2 else ".")
    how = {"type": "text", "pill": "📡 addis-4H Signals", "pill_class": "blu",
           "title_html": ('4 <span class="y">ፍተሻዎች</span>' if am else 'The 4 <span class="y">checks</span>'),
           "body_html": ("1️⃣ Breakout: 4H ሻማ ከ20-ሻማ ከፍታ በላይ (SELL: ከዝቅታ በታች) ይዘጋል<br>2️⃣ Trend lines ይስማማሉ<br>3️⃣ Volume ከአማካይ በላይ<br>4️⃣ Oscillators: Buy / Sell<br><br>አቅጣጫ: ከ50-ቀን አማካይ በላይ → BUY ብቻ · በታች → SELL ብቻ"
                         if am else
                         "1️⃣ Breakout: a 4H candle closes above the 20-candle high (sells: below the low)<br>2️⃣ Trend lines agree<br>3️⃣ Volume above average<br>4️⃣ Oscillators: Buy / Sell<br><br>Side: above the 50-day average → buys only · below → sells only"),
           "src": ("ወርቅ: BUY ብቻ፣ ከ200-ቀን አማካይ በላይ · አክሲዮኖች: BUY ብቻ" if am else "Gold: buys only, above its 200-day · stocks: buys only"),
           "voice": ("አራቱም ፍተሻዎች በተዘጋ የፎር ኤች ሻማ ላይ ሲስማሙ ብቻ ሲግናል ይሰጣል። አቅጣጫውን የሃምሳ ቀን አማካይ ይወስናል።" if am else
                     "A signal needs all four checks on a closed four H candle. The fifty day average sets the side.")}
    day = DAY_AM[gen.strftime("%A")] if am else gen.strftime("%A").upper()
    date = f'{gen.day} {MON_AM[gen.month - 1]} {gen.year}' if am else gen.strftime("%-d %b %Y").upper()
    return {
        "slug": gen.strftime("%A").lower() + "-" + gen.strftime("%Y-%m-%d") + "-scan-" + L, "lang": L, "day": day, "date": date,
        "hook": {"title_html": '4H <span class="y">' + ("ስካን" if am else "SCAN") + '</span>',
                 "sub_html": (f'📒 {lead}<br>' if lead else "") + f'{near}: <b style="color:#fff">{p1["label"]} {p1["n"]}/4</b>' + ("" if lead else f' · {watch}'),
                 "chart": f'SCAN-{p1["name"]}', "voice": "የዛሬው የፎር ኤች ስካን።" if am else "Today's four H scan."},
        "scenes": [
            {"type": "scan", "pill": "📡 addis-4H Signals · " + ("ስካን" if am else "scan"), "pill_class": "blu",
             "title_html": ('ለሲግናል <span class="y">የቀረቡ</span>' if am else 'Closest to a <span class="y">signal</span>'),
             "rows": [{"name": s["label"], "dots": dots(s["n"]), "n": s["n"], "up": s["side"] > 0,
                       "side": ("▲ BUY" if s["side"] > 0 else "▼ SELL") if am else ("▲ buys" if s["side"] > 0 else "▼ sells"),
                       "note": (f'ከ{fmt(s["level"])} {"በላይ" if s["side"] > 0 else "በታች"} ({pct(s["levelDistPct"])})' if am else
                                f'{"above" if s["side"] > 0 else "below"} {fmt(s["level"])} ({pct(s["levelDistPct"])})')} for s in rows],
             "foot_html": ("Breakout · Trend lines · Volume · Oscillators<br>በተዘጋ 4H ሻማ · አቅጣጫው በ50-ቀን አማካይ" if am else
                           "Breakout · Trend lines · Volume · Oscillators<br>on a closed 4H · side set by the 50-day average"),
             "src": (f'{len(scan["symbols"])} ገበያዎች ተቃኝተዋል · {gen.strftime("%H:%M")} · የክትትል ዝርዝር እንጂ ምክር አይደለም' if am else
                     f'Scan of {len(scan["symbols"])} markets · {gen.strftime("%H:%M")} EAT · watchlist, not advice') + (" · crypto only (weekend)" if crypto_only and not am else " · ክሪፕቶ ብቻ (ቅዳሜና እሑድ)" if crypto_only else ""),
             "voice": tv},
            *[pick_scene(s, i) for i, s in enumerate(picks)],
            {"type": "text", "pill": ("📒 ያለፉት 24 ሰዓታት · ታማኝ ውጤት" if am else "📒 Past 24 hours · honest results"), "pill_class": "amb",
             "title_html": ('የትናንቱ <span class="y">ሲግናሎች</span>' if am else 'Yesterday\'s <span class="y">signals</span>'),
             "body_html": ("<br>".join(rev_html[:4]) if rev_html else ("ባለፉት 24 ሰዓታት<br>አዲስ ሲግናል ወይም መውጫ የለም" if am else "No new signals or exits<br>in the past 24 hours")) + f'<br><br><span style="font-size:40px">{paper_line}</span>',
             "src": ("በቀጥታ ሲግናል: BTC, ETH, ZEC, ወርቅ · ከLive ገጹ ጋር አንድ ሕግ" if am else "Live symbols: BTC, ETH, ZEC, gold · same rule as the Live page and alerts"), "voice": review_voice},
            how,
        ],
        "cta": {"line": "እያንዳንዱ ሲግናል በታማኝነት ይመዘገባል —<br>ትርፍም ኪሳራም" if am else "Every signal tracked honestly —<br>wins and losses"},
        "thumb": {"title_html": '4H <span class="y">' + ("ስካን" if am else "SCAN") + '</span>', "sub_html": f'{near}:<br>' + " · ".join(f'{s["label"]} {s["n"]}/4' for s in picks),
                  "chart_top": f'SCAN-{p1["name"]}', "tag_top": f'{p1["label"]} {p1["n"]}/4 {"▲" if p1["side"] > 0 else "▼"}', "tag_top_class": "grn" if p1["side"] > 0 else "red",
                  "chart_bottom": f'SCAN-{picks[-1]["name"]}', "tag_bottom": f'{picks[-1]["label"]} {picks[-1]["n"]}/4 {"▲" if picks[-1]["side"] > 0 else "▼"}',
                  "tag_bottom_class": "grn" if picks[-1]["side"] > 0 else "red",
                  "cover_title_html": '4H<br><span class="y">' + ("ስካን" if am else "SCAN") + '</span>', "cover_sub_html": f'{p1["label"]} {p1["n"]}/4 · {near.lower() if not am else near}',
                  "cover_line": " · ".join(f'{s["label"]} {s["n"]}/4' for s in rows[:4])},
        "mood": mood,
    }

for L in ("en", "am"):
    json.dump(build(L), open(os.path.join(out, f"scan-spec-{L}.json"), "w"), ensure_ascii=False, indent=1)
print(f'specs → {out}/scan-spec-en.json, scan-spec-am.json · mood {mood} · top: ' + ", ".join(f'{s["label"]} {s["n"]}/4' for s in rows))
