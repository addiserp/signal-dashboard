#!/usr/bin/env python3
"""Addis 4H — Sunday weekly video (5–7 min): past week + next week, English or Amharic.

Usage:  python3 shorts/make_weekly.py spec.json OUT_DIR [--scan scan.json] [--snaps SNAPS_DIR] [--voice-dir DIR] [--mood bull|bear|neutral]
  spec.json: see example-weekly-spec.json — "slides" (each with "voice" and an optional "chapter"), "lang" "en" or "am".
  --scan:  scan.json from the "4H scan" workflow → daily charts "W-<SYMBOL>" (90 days, 50-day average; gold also 200-day)
           and 4H charts "SCAN-<SYMBOL>" usable as slide images.
  --snaps: Live-page screenshots → "<NAME>-chart", "<NAME>-sys" crops (like make_short.py); any PNG already in OUT_DIR/_work works too.
  --voice-dir: ready-made voice clips 0.wav, 1.wav, … (and end.wav) — the Amharic MMS clips from the Voice-over workflow.
           Without it the English voice (Kokoro, deep warm female) is used.
Output: <slug>-youtube.mp4 (1920x1080), <slug>-tiktok.mp4 (1080x1920: the 16:9 video framed with the brand),
        <slug>-thumbnail-youtube.png (1280x720), <slug>-cover-tiktok.png, <slug>-sheet.png, <slug>-chapters.txt (YouTube chapters).
Slide types: "title" (title_html, sub_html, image?), "bullets" (kicker?, title_html, bullets[], image?, src?),
             "table" (title_html, head[], rows[[...]], src?), "chart" (title_html, image, caption_html?, src?), "end" (added automatically).
"""
import asyncio, json, math, os, re, shutil, subprocess, sys
import numpy as np
from PIL import Image
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
args = sys.argv[1:]
spec = json.load(open(args[0])); out = os.path.abspath(args[1])
opt = lambda k: args[args.index(k) + 1] if k in args else None
vdir = os.path.abspath(opt("--voice-dir")) if opt("--voice-dir") else None
mood = opt("--mood") or spec.get("mood", "neutral")
work = os.path.join(out, "_work"); os.makedirs(work, exist_ok=True)
for f in ("common.css", "logo.png"): shutil.copy(os.path.join(HERE, f), work)
shutil.copytree(os.path.join(HERE, "fonts"), os.path.join(work, "fonts"), dirs_exist_ok=True)
LANG = spec.get("lang", "en"); slug = spec["slug"]
T = {"en": {"nfa": "⚠ NOT FINANCIAL ADVICE", "weekly": "WEEKLY", "end_t": 'Follow <span class="y">Addis 4H</span>',
            "end_s": "The 4H Scan every day · live charts 24/7<br>Every signal tracked honestly — wins and losses",
            "end_v": "Follow Addis four H for the daily four H scan. Charts never lie.", "band": "Past week · Next week"},
     "am": {"nfa": "⚠ የፋይናንስ ምክር አይደለም", "weekly": "ሳምንታዊ", "end_t": '<span class="y">Addis 4H</span>ን ይከተሉ',
            "end_s": "የ4H ስካን በየቀኑ · ቀጥታ ቻርቶች 24/7<br>እያንዳንዱ ሲግናል በታማኝነት ይመዘገባል — ትርፍም ኪሳራም",
            "end_v": "ለዕለታዊ የፎር ኤች ስካን አዲስ ፎር ኤችን ይከተሉ። ቻርት አይዋሽም።", "band": "ያለፈው ሳምንት · የሚመጣው ሳምንት"}}[LANG]
slides = list(spec["slides"])
if not slides or slides[-1].get("type") != "end":
    slides.append({"type": "end", "voice": T["end_v"], "chapter": spec.get("end_chapter")})

# ---------- images ----------
if opt("--snaps"):
    for f in sorted(os.listdir(opt("--snaps"))):
        if f.endswith(".jpg"):
            im = Image.open(os.path.join(opt("--snaps"), f)); n = f[:-4]
            im.crop((535, 95, 1910, 1000)).save(os.path.join(work, f"{n}-chart.png"))
            im.crop((10, 95, 525, 340)).save(os.path.join(work, f"{n}-dxy.png"))
if opt("--scan"):
    import matplotlib; matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    scan = json.load(open(opt("--scan")))
    fmt = lambda x: f"{x:,.0f}" if abs(x) >= 1000 else f"{x:,.2f}" if abs(x) >= 1 else f"{x:.4f}"
    def draw(s, C, key, title, smas=()):
        fig = plt.figure(figsize=(16, 9), dpi=100); ax = fig.add_axes([0.02, 0.05, 0.88, 0.85]); bg = "#0b1220"
        fig.patch.set_facecolor(bg); ax.set_facecolor(bg)
        closes = [x[4] for x in s.get("daily", [])]
        off = len(closes) - len(C)
        for n, colr in smas:
            if len(closes) >= n:
                ys = [sum(closes[i - n + 1:i + 1]) / n if i >= n - 1 else None for i in range(len(closes))][off:]
                xs = [i for i, y in enumerate(ys) if y is not None]
                ax.plot(xs, [ys[i] for i in xs], color=colr, lw=3, label=f"{n}-day average")
        for i, (t, o, h, l, c) in enumerate(C):
            cl = "#22c55e" if c >= o else "#ef4444"
            ax.plot([i, i], [l, h], color=cl, lw=2); ax.add_patch(plt.Rectangle((i - 0.34, min(o, c)), 0.68, max(abs(c - o), (h - l) * 0.02), color=cl))
        ax.yaxis.tick_right(); ax.tick_params(colors="#94a3b8", labelsize=18); ax.set_xticks([]); ax.grid(axis="y", color="#1e293b")
        for sp in ax.spines.values(): sp.set_visible(False)
        if smas: ax.legend(loc="upper left", facecolor=bg, edgecolor="#334155", labelcolor="#e2e8f0", fontsize=18)
        ax.set_title(title, color="#e2e8f0", fontsize=26, fontweight="bold", loc="left", pad=10)
        fig.savefig(os.path.join(work, f"{key}.png"), facecolor=bg); plt.close(fig)
    for s in scan["symbols"]:
        if s.get("daily"):
            draw(s, s["daily"][-90:], f'W-{s["name"]}', f'{s["label"]} · 1D · last 90 days', ((50, "#38bdf8"),) + (((200, "#facc15"),) if s["kind"] == "gold" else ()))
        if s.get("candles"):
            draw({}, s["candles"], f'SCAN-{s["name"]}', f'{s["label"]} · 4H · last 8 days')

# ---------- voice ----------
VSR = 24000
def load_clip(key):
    for ext in (".wav", ".mp3"):
        f = os.path.join(vdir, f"{key}{ext}")
        if os.path.exists(f):
            raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", f, "-f", "f32le", "-ac", "1", "-ar", str(VSR), "-"], check=True, capture_output=True).stdout
            return np.frombuffer(raw, dtype=np.float32).astype(np.float64)
    raise SystemExit(f"missing voice clip {key}.wav in {vdir}")
if vdir:
    clips = [load_clip("end" if s["type"] == "end" and i == len(slides) - 1 and i >= len(spec["slides"]) else str(i)) for i, s in enumerate(slides)]
else:
    import urllib.request
    from kokoro_onnx import Kokoro
    cache = os.path.expanduser("~/.cache/addis-tts"); os.makedirs(cache, exist_ok=True)
    base = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
    for f in ("kokoro-v1.0.int8.onnx", "voices-v1.0.bin"):
        if not os.path.exists(os.path.join(cache, f)): urllib.request.urlretrieve(base + f, os.path.join(cache, f))
    kok = Kokoro(os.path.join(cache, "kokoro-v1.0.int8.onnx"), os.path.join(cache, "voices-v1.0.bin"))
    VOICE = kok.get_voice_style("af_kore") * 0.8 + kok.get_voice_style("af_heart") * 0.2
    def say(text):
        parts = [p for p in re.split(r"(?<=[.!?])\s+", text.strip()) if p]
        a = []
        for p in parts: a += [kok.create(p, voice=VOICE, speed=1.05, lang="en-us")[0].astype(np.float64), np.zeros(int(VSR * 0.25))]
        return np.concatenate(a[:-1]) if a else np.zeros(VSR)
    clips = [say(s["voice"]) for s in slides]
durs = [max(4, math.ceil(len(c) / VSR + 1.2)) for c in clips]
total = sum(durs)
print(f"voice: {len(slides)} slides, {total // 60}:{total % 60:02d} total")
if not vdir and not (240 <= total <= 480): print(f"NOTE: {total}s — the target is 5–7 min (300–420 s)")

# ---------- pages ----------
CSS = '''<meta charset="utf-8"><link rel="stylesheet" href="common.css"><style>
body{width:1920px;height:1080px;position:relative;background:radial-gradient(120% 90% at 30% 20%,#13233d 0%,#070b12 65%)}
.top{position:absolute;left:70px;right:70px;top:46px;display:flex;align-items:center;gap:26px}
.top .logo{font-size:34px}.top .logo img{width:64px;height:64px}
.kick{font-size:30px;font-weight:900;letter-spacing:.12em;color:#38bdf8}
.nfa{margin-left:auto;font-size:24px;color:#facc15;border:2px solid #facc15;border-radius:12px;padding:6px 14px;font-weight:800}
.z{position:absolute;left:70px;right:70px;top:150px;bottom:90px;display:flex;gap:56px;align-items:flex-start}
.col{flex:1;min-width:0}
h1{font-size:78px;font-weight:900;line-height:1.06}
.sub{font-size:42px;font-weight:700;color:#cbd5e1;line-height:1.35;margin-top:24px}
ul{list-style:none;margin-top:30px}li{font-size:42px;font-weight:700;line-height:1.3;margin:0 0 22px;color:#e2e8f0;padding-left:44px;position:relative}
li:before{content:"▸";position:absolute;left:0;color:#facc15}
.img{flex:1.15;min-width:0}.img img{width:100%;border:3px solid #263247;border-radius:20px;box-shadow:0 30px 80px rgba(0,0,0,.6);display:block}
table{border-collapse:collapse;margin-top:30px;width:100%}th{font-size:28px;color:#94a3b8;text-align:left;padding:10px 18px;border-bottom:2px solid #334155;font-weight:800}
td{font-size:40px;font-weight:800;padding:14px 18px;border-bottom:1px solid #1e293b}
.cap{font-size:34px;color:#cbd5e1;margin-top:18px;font-weight:700}
.src{position:absolute;left:70px;right:70px;bottom:34px;font-size:22px;color:#64748b}
.chap{position:absolute;right:70px;bottom:30px;font-size:24px;color:#94a3b8;font-weight:800}
</style>'''
def top(s): return f'<div class="top"><div class="logo"><img src="logo.png">Addis 4H</div><span class="kick">{s.get("kicker", T["weekly"] + " · " + spec["week_label"])}</span><span class="nfa">{T["nfa"]}</span></div>'
def imgtag(k): return f'<img src="{k}.png">' if k else ""
def page(s):
    t = s["type"]
    if t == "title":
        body = f'<div class="col" style="padding-top:60px"><h1 style="font-size:104px">{s["title_html"]}</h1><div class="sub" style="font-size:48px">{s.get("sub_html", "")}</div></div>' + (f'<div class="img">{imgtag(s["image"])}</div>' if s.get("image") else "")
    elif t == "bullets":
        lis = "".join(f"<li>{b}</li>" for b in s["bullets"])
        body = f'<div class="col"><h1>{s["title_html"]}</h1><ul>{lis}</ul></div>' + (f'<div class="img">{imgtag(s["image"])}</div>' if s.get("image") else "")
    elif t == "table":
        head = "".join(f"<th>{h}</th>" for h in s.get("head", []))
        rows = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in s["rows"])
        body = f'<div class="col"><h1>{s["title_html"]}</h1><table><tr>{head}</tr>{rows}</table></div>'
    elif t == "chart":
        body = f'<div class="col" style="flex:0 0 560px"><h1 style="font-size:66px">{s["title_html"]}</h1><div class="cap">{s.get("caption_html", "")}</div></div><div class="img" style="flex:1">{imgtag(s["image"])}</div>'
    else:  # end
        body = f'<div class="col" style="text-align:center;padding-top:70px"><img src="logo.png" style="width:220px;height:220px;border-radius:22%;box-shadow:0 30px 90px rgba(56,189,248,.35)"><h1 style="margin-top:44px">{T["end_t"]}</h1><div class="sub">{T["end_s"]}</div><div style="font-size:40px;font-weight:900;margin-top:36px">Charts never lie</div></div>'
    return f'<html><head>{CSS}</head><body>{top(s)}<div class="z">{body}</div><div class="src">{s.get("src", "")}</div><div class="chap">{s.get("chapter") or ""}</div></body></html>'

th = spec["thumb"]
THUMB = f'''<html><head><link rel="stylesheet" href="common.css"><style>
body{{width:1280px;height:720px;position:relative;background:#070b12}}
.c{{position:absolute;right:0;top:0;width:720px;height:720px;background:url({th.get("image", "")}.png) center/cover;filter:saturate(1.3) contrast(1.1)}}
.f{{position:absolute;inset:0;background:linear-gradient(90deg,#070b12 0%,#070b12 42%,rgba(7,11,18,.5) 58%,rgba(7,11,18,0) 75%)}}
.w{{position:absolute;left:50px;top:44px;width:680px}}.logo{{font-size:28px}}.logo img{{width:58px;height:58px}}
.k{{margin-top:24px;font-size:30px;font-weight:900;letter-spacing:.12em;color:#38bdf8}}
h1{{font-size:{th.get("size", 100)}px;line-height:.95;font-weight:900;margin-top:12px}}.s{{margin-top:22px;font-size:40px;font-weight:900;line-height:1.15}}
.n{{display:inline-block;margin-top:24px;font-size:22px;color:#facc15;border:2px solid #facc15;border-radius:10px;padding:5px 12px;font-weight:800}}
</style></head><body><div class="c"></div><div class="f"></div><div class="w"><div class="logo"><img src="logo.png">Addis 4H</div>
<div class="k">{T["weekly"]} · {spec["week_label"]}</div><h1>{th["title_html"]}</h1><div class="s">{th.get("sub_html", "")}</div><span class="n">{T["nfa"]}</span></div></body></html>'''
FRAME = f'''<html><head><link rel="stylesheet" href="common.css"><style>
body{{width:1080px;height:1920px;position:relative;background:radial-gradient(120% 70% at 50% 25%,#13233d 0%,#070b12 62%)}}
.w{{position:absolute;left:60px;right:60px;top:230px}}.logo{{font-size:42px}}.logo img{{width:84px;height:84px}}
.k{{margin-top:30px;font-size:40px;font-weight:900;letter-spacing:.12em;color:#38bdf8}}
h1{{font-size:84px;line-height:1.02;font-weight:900;margin-top:12px}}
.b{{position:absolute;left:60px;right:60px;top:1320px;font-size:46px;font-weight:900;line-height:1.4}}
.n{{display:inline-block;margin-top:26px;font-size:30px;color:#facc15;border:2px solid #facc15;border-radius:12px;padding:6px 16px}}
</style></head><body><div class="w"><div class="logo"><img src="logo.png">Addis 4H</div><div class="k">{T["weekly"]} · {spec["week_label"]}</div>
<h1>{th.get("cover_title_html", th["title_html"])}</h1></div>
<div class="b">{T["band"]}<br><span style="color:#cbd5e1;font-size:38px">Charts never lie</span><br><span class="n">{T["nfa"]}</span></div></body></html>'''
COVER = FRAME.replace('top:1320px', 'top:1500px').replace("</body>", f'<div style="position:absolute;left:0;right:0;top:700px;height:720px;background:url({th.get("image", "")}.png) center/cover"></div></body>')

async def render():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={"width": 1920, "height": 1080})
        for i, s in enumerate(slides):
            fn = os.path.join(work, f"w{i}.html"); open(fn, "w").write(page(s))
            await pg.goto("file://" + fn); await pg.wait_for_timeout(300); await pg.screenshot(path=os.path.join(work, f"w{i}.png"))
        for html, w, h, path in [(THUMB, 1280, 720, os.path.join(out, f"{slug}-thumbnail-youtube.png")),
                                 (FRAME, 1080, 1920, os.path.join(work, "frame-tiktok.png")), (COVER, 1080, 1920, os.path.join(out, f"{slug}-cover-tiktok.png"))]:
            fn = os.path.join(work, os.path.basename(path) + ".html"); open(fn, "w").write(html)
            q = await b.new_page(viewport={"width": w, "height": h}); await q.goto("file://" + fn); await q.wait_for_timeout(400)
            await q.screenshot(path=path); await q.close()
        await b.close()
asyncio.run(render())

# ---------- video ----------
def ff(*a): subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *a], check=True)
parts = []
for i, d in enumerate(durs):
    o = os.path.join(work, f"wp{i}.mp4")
    ff("-loop", "1", "-framerate", "30", "-i", os.path.join(work, f"w{i}.png"), "-t", str(d), "-vf",
       f"format=yuv420p,fade=t=in:st=0:d=0.4,fade=t=out:st={d - 0.4}:d=0.4", "-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage",
       "-crf", "23", "-r", "30", "-pix_fmt", "yuv420p", o)
    parts.append(o)
lst = os.path.join(work, "wlist.txt"); open(lst, "w").write("".join(f"file '{p}'\n" for p in parts))
joined = os.path.join(work, "wjoined.mp4"); ff("-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", joined)
v = np.zeros(int((total + 1) * VSR)); t0 = 0
for c, d in zip(clips, durs):
    i0 = int((t0 + 0.5) * VSR); v[i0:i0 + len(c)] += c[: len(v) - i0]; t0 += d
v = v[: int(total * VSR)]; v /= max(1e-6, np.abs(v).max()) / 0.9
import soundfile as sf
vw = os.path.join(work, "wvoice.wav"); sf.write(vw, v, VSR)
mw = os.path.join(work, f"wmusic-{mood}.wav"); subprocess.run([sys.executable, os.path.join(HERE, "music.py"), mood, str(total + 1), mw], check=True)
yt = os.path.join(out, f"{slug}-youtube.mp4")
ff("-i", joined, "-i", vw, "-i", mw, "-filter_complex",
   f"[1:a]aresample=44100,pan=stereo|c0=c0|c1=c0,asplit=2[v][vk];[2:a]aresample=44100,volume=0.12,afade=t=out:st={total - 3}:d=3[m];"
   f"[m][vk]sidechaincompress=threshold=0.05:ratio=6:attack=20:release=400[md];[md][v]amix=inputs=2:normalize=0,alimiter=limit=0.95,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=44100[a]",
   "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-t", str(total), "-movflags", "+faststart", yt)
tt = os.path.join(out, f"{slug}-tiktok.mp4")
ff("-loop", "1", "-framerate", "30", "-i", os.path.join(work, "frame-tiktok.png"), "-i", yt, "-filter_complex",
   "[1:v]scale=1080:608[v];[0:v][v]overlay=0:660:shortest=1,format=yuv420p[o]", "-map", "[o]", "-map", "1:a", "-c:v", "libx264", "-preset", "veryfast",
   "-tune", "stillimage", "-crf", "24", "-r", "30", "-c:a", "copy", "-t", str(total), "-movflags", "+faststart", tt)

# chapters (YouTube needs the first at 0:00, at least 3, each ≥ 10 s)
ch, t0 = [], 0
for s, d in zip(slides, durs):
    if s.get("chapter") and (not ch or ch[-1][1] != s["chapter"]): ch.append((t0, s["chapter"]))
    t0 += d
if ch and ch[0][0] != 0: ch[0] = (0, ch[0][1])
open(os.path.join(out, f"{slug}-chapters.txt"), "w").write("\n".join(f"{t // 60}:{t % 60:02d} {n}" for t, n in ch) + "\n")
ims = [Image.open(os.path.join(work, f"w{i}.png")).resize((384, 216)) for i in range(len(slides))]
cols = 4; rows_n = math.ceil(len(ims) / cols)
sheet = Image.new("RGB", (cols * 394, rows_n * 226), (40, 40, 40))
for i, im in enumerate(ims): sheet.paste(im, ((i % cols) * 394, (i // cols) * 226))
sheet.save(os.path.join(out, f"{slug}-sheet.png"))
print(f"done: {total // 60}:{total % 60:02d} · {len(slides)} slides → {yt}, {tt}")
