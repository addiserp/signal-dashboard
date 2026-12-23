# Runs a real OBS on a virtual screen, streaming to a local RTMP server, and lets the watchdog recover it. Used by GitHub Actions.
import json, logging, os, re, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import obs_watchdog as W
logging.basicConfig(level=logging.INFO, format="%(asctime)s  %(message)s", datefmt="%H:%M:%S", stream=sys.stdout)
for n in ("obsws_python", "websocket"): logging.getLogger(n).setLevel(logging.CRITICAL)
C = os.path.expanduser("~/.config/obs-studio"); P = C + "/basic/profiles/Test"; os.makedirs(P, exist_ok=True); os.makedirs(C + "/basic/scenes", exist_ok=True); os.makedirs(C + "/plugin_config/obs-websocket", exist_ok=True)
w = lambda f, t: open(f, "w").write(t)
ini = "[General]\nFirstRun=true\nLastVersion=520093697\nInfoIncrement=99\nEnableAutoUpdates=false\nBrowserHWAccel=false\n[Basic]\nProfile=Test\nProfileDir=Test\nSceneCollection=Test\nSceneCollectionFile=Test\n[BasicWindow]\nWarnBeforeStoppingStream=false\n"
w(C + "/global.ini", ini); w(C + "/user.ini", ini)
w(P + "/basic.ini", "[General]\nName=Test\n[Output]\nMode=Simple\nReconnect=true\n[SimpleOutput]\nVBitrate=800\nStreamEncoder=x264\n[Video]\nBaseCX=640\nBaseCY=360\nOutputCX=640\nOutputCY=360\nFPSCommon=10\n")
w(P + "/service.json", json.dumps({"type": "rtmp_custom", "settings": {"server": "rtmp://127.0.0.1/live", "key": "test"}}))
w(C + "/plugin_config/obs-websocket/config.json", json.dumps({"alerts_enabled": False, "auth_required": True, "first_load": False, "server_enabled": True, "server_password": "test1234", "server_port": 4455}))
media = open("media.log", "w"); subprocess.Popen(["./mediamtx"], stdout=media, stderr=media)
subprocess.Popen(["Xvfb", ":9", "-screen", "0", "1280x800x24"]); os.environ.update(DISPLAY=":9", LIBGL_ALWAYS_SOFTWARE="1"); time.sleep(2); subprocess.Popen(["openbox"])
cfg = W.load_config(None); cfg.set("obs", "password", "test1234"); cfg.set("obs", "start_wait_sec", "90"); cfg.set("obs", "launch_cmd", "obs --startstreaming --disable-shutdown-check --minimize-to-tray --multi")
o = W.Obs(cfg); bad = 0
def ok(n, c, x=""):
    global bad; print(("ok   " if c else "FAIL ") + n, x, flush=True); bad += not c
up = W.upload_test(samples=3, pause=1); ok("upload speed test works", bool(up) and up[0] > 1, str(up))
def events(): return [(m[1], m[2]) for m in re.finditer(r"\d{4}/\d\d/\d\d (\d\d:\d\d:\d\d) INF \[RTMP\].*?(is publishing|closed)", open("media.log").read())]
sec = lambda t: sum(int(a) * b for a, b in zip(t.split(":"), (3600, 60, 1)))
ok("OBS opens and streams", o.open_obs(), str(o.status())); time.sleep(8)
cl = o._client(); scene = cl.get_scene_list().current_program_scene_name
try: cl.create_input(scene, "Live screen", "browser_source", {"url": "about:blank", "width": 320, "height": 180}, True); has = True
except Exception as e: has = False; print("browser source:", e)
print("input kinds:", [k for k in cl.get_input_kind_list(True).input_kinds if "browser" in k]); cl.disconnect(); ok("browser source added", has); time.sleep(3); s1 = o.status(); time.sleep(3); s2 = o.status(); ok("data is flowing", s2.bytes > s1.bytes, f"{s1.bytes} -> {s2.bytes}")
class H(logging.Handler):
    def __init__(self): super().__init__(); self.t = []
    def emit(self, r): self.t.append(r.getMessage())
h = H(); logging.getLogger("watchdog").addHandler(h)
ok("recover: stop, wait 60 s, refresh, start", o.recover(60)); ok("the browser source was refreshed", any("Refreshed browser sources: Live screen" in x for x in h.t))
time.sleep(6); e = events(); print(e); off = sec(e[-1][0]) - sec([x for x in e if x[1] == "closed"][-1][0]); ok("the server saw no stream during the wait", off >= 60, f"{off} s off")
ok("recover with an OBS restart", o.recover(40, restart_obs=True)); time.sleep(6); e = events(); print(e); off = sec(e[-1][0]) - sec([x for x in e if x[1] == "closed"][-1][0]); ok("off during the OBS restart too", off >= 40, f"{off} s off")
o.close_obs(); ok("OBS found closed is opened again", not o.status().reachable and o.recover(5)); time.sleep(4); ok("and streams", o.status().streaming)
print(f"{bad} failed" if bad else "all passed"); subprocess.run(["pkill", "obs"]); subprocess.run(["pkill", "mediamtx"]); subprocess.run(["pkill", "Xvfb"]); sys.exit(bad > 0)
