import asyncio, json, os, edge_tts
os.makedirs("out", exist_ok=True)
async def main():
    for l in json.load(open("tts/lines.json")):
        for attempt in range(4):
            try:
                await edge_tts.Communicate(l["text"], "am-ET-MekdesNeural", rate="-4%", pitch="-6Hz").save(f"out/{l['id']}.mp3"); break
            except Exception as e:
                print("retry", l["id"], e); await asyncio.sleep(3)
        else: raise SystemExit("failed " + l["id"])
        print("ok", l["id"], flush=True)
asyncio.run(main())
