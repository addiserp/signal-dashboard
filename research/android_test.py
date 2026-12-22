# Drives the installed app through adb. Finds things by the text on screen (the page's accessibility tree).
import re, subprocess, sys, time, os
api = int(sys.argv[1]); PKG = "com.addiserp.signals"; os.makedirs("shots", exist_ok=True); bad = 0
def sh(c, t=60):
    try: return subprocess.run("adb " + c, shell=True, capture_output=True, text=True, timeout=t).stdout
    except subprocess.TimeoutExpired: return ""
def shot(n): sh(f"exec-out screencap -p > shots/{api}-{n}.png")
def nodes():
    sh("shell rm -f /sdcard/u.xml"); sh("shell uiautomator dump /sdcard/u.xml"); x = sh("exec-out cat /sdcard/u.xml"); out = []
    for m in re.finditer(r"<node [^>]*>", x):
        g = lambda k: (re.search(k + r'="([^"]*)"', m[0]) or [0, ""])[1]
        b = re.findall(r"\d+", g("bounds")); out.append((g("text") or g("content-desc"), g("class"), [int(v) for v in b], g("package")))
    return out
def find(t, wait=20, exact=False):
    end = time.time() + wait
    while time.time() < end:
        for n in nodes():
            if (n[0] == t if exact else t in n[0]) and len(n[2]) == 4 and n[2][3] > n[2][1]: return n
        time.sleep(1)
def tap(t, wait=20, exact=True):
    n = find(t, wait, exact)
    if n: b = n[2]; sh(f"shell input tap {(b[0]+b[2])//2} {(b[1]+b[3])//2}"); time.sleep(1.5)
    return n
def ok(name, c, extra=""):
    global bad; print(("ok   " if c else "FAIL ") + name, "" if c else extra, flush=True); bad += not c
front = lambda: PKG in (re.search(r"(topResumedActivity|mResumedActivity|ResumedActivity)[^\n]*", sh("shell dumpsys activity activities")) or [""])[0]
print(sh("install -r app/build/outputs/apk/release/app-release.apk", 180).strip())
info = sh(f"shell dumpsys package {PKG}"); print(re.findall(r"targetSdk=\d+|versionName=\S+", info))
ok("targets Android 16", "targetSdk=36" in info)
sh("logcat -c"); sh(f"shell am start -W -n {PKG}/com.signals.dashboard.MainActivity"); time.sleep(12)
for _ in range(3): tap("Wait", 2)
shot("1-start"); ok("risk notice on first start", tap("I understand", 60)); ok("setup wizard", find("What do you trade?", 40)); shot("1b-setup"); tap("Stocks", 10, False)
for see in ("Which timeframes", "When do you trade", "How much do you risk"): tap("Next", 20); ok("  step: " + see, find(see, 30))
shot("1c-setup-risk")
if api >= 33:
    tap("Next"); ok("  step: notifications", find("Get signals on your phone", 30)); shot("1d-setup-notify"); tap("Finish"); ok("  permission question", tap("Allow", 30))
else: tap("Finish")
ok("Signals screen", find("My symbols", 60)); time.sleep(10); shot("2-signals")
size = [int(v) for v in re.findall(r"\d+", sh("shell wm size"))][-2:]
n = nodes(); wv = [x for x in n if "WebView" in x[1]]; print("screen", size, "webview", [w[2] for w in wv][:2])
if wv: b = wv[0][2]; ok("page starts below the status bar", b[1] > 40, b); ok("page ends above the navigation bar", b[3] < size[1] or api < 30, b)
ok("live prices", any(re.search(r"\d,\d{3}", x[0]) for x in n), [x[0] for x in n if x[0]][:40])
for t, see in [("Chart", "Structure on"), ("Tools", "Trade calculator"), ("Market", "Bitcoin Daily Market Grade"), ("More", "Phone notifications")]:
    ok("open " + t, tap(t)); ok("  shows " + see, find(see, 60), [x[0] for x in nodes() if x[0]][:25]); shot("3-" + t.lower())
tap("Tools"); e = [x for x in nodes() if "EditText" in x[1]]
if e:
    b = e[0][2]; sh(f"shell input tap {(b[0]+b[2])//2} {(b[1]+b[3])//2}"); time.sleep(3); shot("4-keyboard"); sh("shell input keyevent 111"); time.sleep(1)
ok("calculator has fields", len(e) >= 4, len(e))
sh("shell input keyevent 4"); time.sleep(2)
if not find("My symbols", 25): sh("shell input keyevent 4"); time.sleep(2)      # the first back only closed the keyboard
shot("4-back"); ok("back returns to Signals", find("My symbols", 60)); ok("app still open", front())
sh("shell input keyevent 4"); time.sleep(3); ok("back again leaves the app", not front()); shot("5-left")
sh(f"shell am start -n {PKG}/com.signals.dashboard.MainActivity"); time.sleep(8); ok("opens again", find("My symbols", 60))
tap("More"); ok("preferences can be reopened", tap("My preferences", 30) and find("What do you trade?", 30)); shot("6-again")
jobs = sh("shell dumpsys jobscheduler"); ok("hourly check is scheduled", PKG in jobs or api < 33)
log = sh("logcat -d"); crash = [l for l in log.splitlines() if ("FATAL EXCEPTION" in l and "UiAutomation" not in l) or (PKG in l and "ANR in" in l)]; web = re.findall(r"chromium[^\n]*(?:Uncaught|SyntaxError)[^\n]*", log); print("page errors:", web[:4] or "none")
print("restarts:", re.findall(r"page still blank[^\n]*", log) or "none")
if bad: print("\n".join([l[:200] for l in log.splitlines() if re.search(r"chromium|WebView|Zygote.*webview|cr_|Addis4H|lowmemory", l)][:50]))
ok("no crash", not crash, crash[:3])
print(f"{bad} failed" if bad else "all passed"); sys.exit(1 if bad else 0)
