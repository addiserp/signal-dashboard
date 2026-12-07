#!/usr/bin/env python3
"""Addis 4H — voice clips for a Short in another language (run by .github/workflows/voice.yml on GitHub's servers,
which can reach Microsoft's neural voices through edge-tts).

  python3 shorts/voice.py spec.json            → prints the lines JSON to paste into the workflow input "lines"
  python3 shorts/voice.py --make LINES_JSON OUT_DIR VOICE RATE   (used by the workflow)

Lines JSON: {"hook": "...", "0": "...", "1": "...", ..., "cta-youtube": "...", "cta-tiktok": "..."}  → OUT_DIR/<key>.mp3
Amharic female voice: am-ET-MekdesNeural (male: am-ET-AmehaNeural). Numbers should be written as words in the language.
"""
import asyncio, json, os, sys

CTA = {"am": {"cta-youtube": "ለሳምንታዊ የገበያ መረጃ ሰብስክራይብ ያድርጉ። ቻርት አይዋሽም።",
              "cta-tiktok": "ለሳምንታዊ የገበያ መረጃ ይከተሉን። ቻርት አይዋሽም።"}}

if sys.argv[1] != "--make":
    spec = json.load(open(sys.argv[1]))
    lines = {"hook": spec["hook"]["voice"], **{str(i): s["voice"] for i, s in enumerate(spec["scenes"])}}
    lines.update(spec.get("cta_voice") or CTA.get(spec.get("lang", "en"), {}))
    print(json.dumps(lines, ensure_ascii=False))
    sys.exit()

import edge_tts
lines, out, voice, rate = json.loads(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5]
os.makedirs(out, exist_ok=True)
async def run():
    for k, text in lines.items():
        for attempt in range(3):
            try:
                await edge_tts.Communicate(text, voice, rate=rate).save(os.path.join(out, f"{k}.mp3")); print(f"{k}: ok"); break
            except Exception as e:
                print(f"{k}: retry ({e})"); await asyncio.sleep(3)
        else: raise SystemExit(f"{k}: failed")
asyncio.run(run())
