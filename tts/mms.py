import json, os, torch, scipy.io.wavfile as w
from transformers import VitsModel, AutoTokenizer
os.makedirs("out", exist_ok=True)
tok = AutoTokenizer.from_pretrained("facebook/mms-tts-amh"); m = VitsModel.from_pretrained("facebook/mms-tts-amh")
print("is_uroman", getattr(tok, "is_uroman", None))
ur = None
if getattr(tok, "is_uroman", False):
    import uroman; ur = uroman.Uroman()
for l in json.load(open("tts/lines.json")):
    txt = ur.romanize_string(l["text"]) if ur else l["text"]
    torch.manual_seed(7)
    with torch.no_grad(): y = m(**tok(txt, return_tensors="pt")).waveform[0].numpy()
    w.write(f"out/{l['id']}.wav", m.config.sampling_rate, y); print("ok", l["id"], round(len(y) / m.config.sampling_rate, 1), flush=True)
