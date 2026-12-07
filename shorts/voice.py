#!/usr/bin/env python3
"""Addis 4H — voice clips for a video in another language (run by .github/workflows/voice.yml on GitHub's servers,
which can reach the voice models).

  python3 shorts/voice.py spec.json            → prints the lines JSON to paste into the workflow input "lines"
  python3 shorts/voice.py --make LINES_JSON OUT_DIR ENGINE VOICE RATE   (used by the workflow)

Lines JSON: {"hook": "...", "0": "...", "1": "...", ..., "cta-youtube": "...", "cta-tiktok": "..."}  → OUT_DIR/<key>.wav|.mp3
ENGINE "mms" (default for Amharic): Meta MMS-TTS facebook/mms-tts-amh — the male Amharic voice of the quantum-vs-bitcoin
       explainer (seed 7); each line is spoken sentence by sentence (split on ። ? !) with short pauses.
ENGINE "edge": Microsoft neural voices (VOICE e.g. am-ET-MekdesNeural female, am-ET-AmehaNeural male; RATE e.g. +4%).
Write numbers as words in the language ("አርባ ስድስት ሺህ ዘጠኝ መቶ").
Specs: a Short spec (hook + scenes) or a weekly spec (make_weekly.py: slides with "voice") — keys follow each builder.
"""
import asyncio, json, os, re, sys

CTA = {"am": {"cta-youtube": "ሰብስክራይብ ያድርጉ። ቻርት አይዋሽም።",
              "cta-tiktok": "ይከተሉን። ቻርት አይዋሽም።"}}

if sys.argv[1] != "--make":
    spec = json.load(open(sys.argv[1]))
    if "slides" in spec:   # weekly long video: one clip per slide
        lines = {str(i): s["voice"] for i, s in enumerate(spec["slides"])}
        if spec.get("lang") == "am" and (not spec["slides"] or spec["slides"][-1].get("type") != "end"):
            lines["end"] = "ለዕለታዊ የፎር ኤች ስካን አዲስ ፎር ኤችን ይከተሉ። ቻርት አይዋሽም።"   # the end slide make_weekly.py adds
    else:
        lines = {"hook": spec["hook"]["voice"], **{str(i): s["voice"] for i, s in enumerate(spec["scenes"])}}
        lines.update(spec.get("cta_voice") or CTA.get(spec.get("lang", "en"), {}))
    print(json.dumps(lines, ensure_ascii=False))
    sys.exit()

lines, out, engine, voice, rate = json.loads(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6]
os.makedirs(out, exist_ok=True)

if engine == "mms":
    import numpy as np, torch, scipy.io.wavfile as wf
    from transformers import VitsModel, AutoTokenizer
    tok = AutoTokenizer.from_pretrained("facebook/mms-tts-amh"); m = VitsModel.from_pretrained("facebook/mms-tts-amh")
    ur = None
    if getattr(tok, "is_uroman", False):
        import uroman; ur = uroman.Uroman()
    sr = m.config.sampling_rate
    for k, text in lines.items():
        parts = [p.strip() for p in re.split(r"(?<=[።?!])\s*", text) if p.strip()]
        audio = []
        for p in parts:
            torch.manual_seed(7)
            with torch.no_grad():
                y = m(**tok(ur.romanize_string(p) if ur else p, return_tensors="pt")).waveform[0].numpy()
            audio += [y, np.zeros(int(sr * 0.28), dtype=np.float32)]
        a = np.concatenate(audio[:-1]) if audio else np.zeros(sr // 2, dtype=np.float32)
        wf.write(os.path.join(out, f"{k}.wav"), sr, (a / max(1e-6, np.abs(a).max()) * 0.9).astype(np.float32))
        print(f"{k}: ok {len(a) / sr:.1f}s", flush=True)
else:
    import edge_tts
    async def run():
        for k, text in lines.items():
            for attempt in range(3):
                try:
                    await edge_tts.Communicate(text, voice, rate=rate).save(os.path.join(out, f"{k}.mp3")); print(f"{k}: ok"); break
                except Exception as e:
                    print(f"{k}: retry ({e})"); await asyncio.sleep(3)
            else: raise SystemExit(f"{k}: failed")
    asyncio.run(run())
