import asyncio, os, subprocess
os.makedirs("out", exist_ok=True)
TEXT = "በዚህ ሳምንት የአሜሪካ ከፍተኛ የሳይበር ደህንነት ተቋማት ሁሉም ወደ ኳንተምን የሚቋቋም ምስጠራ እንዲቀየር አሳሰቡ። ታዲያ ኳንተም ኮምፒውተር ምንድነው? ገንዘብዎን የሚጠብቀውን ኮድ በእርግጥ ሊሰብረው ይችላል? ታሪኩን ደረጃ በደረጃ እንመልከት።"
async def edge():
    import edge_tts
    await edge_tts.Communicate(TEXT, "am-ET-MekdesNeural").save("out/1-mekdes-natural.mp3")
    await edge_tts.Communicate(TEXT, "am-ET-MekdesNeural", rate="-10%").save("out/2-mekdes-slower.mp3")
    await edge_tts.Communicate(TEXT, "am-ET-AmehaNeural").save("out/3-ameha-male.mp3")
    await edge_tts.Communicate(TEXT, "am-ET-AmehaNeural", rate="-6%", pitch="-4Hz").save("out/4-ameha-male-deeper.mp3")
try: asyncio.run(edge())
except Exception as e: print("edge failed", e)
try:
    from gtts import gTTS
    gTTS(TEXT, lang="am").save("out/5-google-female.mp3")
except Exception as e: print("gtts failed", e)
try:
    import torch, scipy.io.wavfile as w
    from transformers import VitsModel, AutoTokenizer
    tok = AutoTokenizer.from_pretrained("facebook/mms-tts-amh"); m = VitsModel.from_pretrained("facebook/mms-tts-amh")
    txt = TEXT
    if getattr(tok, "is_uroman", False):
        import uroman as ur; txt = ur.Uroman().romanize_string(TEXT)
    with torch.no_grad(): y = m(**tok(txt, return_tensors="pt")).waveform[0].numpy()
    w.write("out/6-meta-mms.wav", m.config.sampling_rate, y)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", "out/6-meta-mms.wav", "out/6-meta-mms.mp3"]); os.remove("out/6-meta-mms.wav")
except Exception as e: print("mms failed", repr(e))
print(os.listdir("out"))
