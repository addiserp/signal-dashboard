#!/usr/bin/env python3
"""Addis 4H ETF flow sync: runs on your own PC once or twice a day.

GitHub's servers are blocked by Cloudflare at SoSoValue and Farside, so this script fetches the US spot Bitcoin
ETF daily net flows from YOUR connection and saves them to grade/etf-flows.json in the signal-dashboard repo.
Saving that file starts the "Daily Market Grade data" workflow, which re-scores the grade with real ETF flows.

Only Python's standard library is used. Settings live in etf_sync.ini next to this file (see etf_sync.example.ini).
    python3 etf_sync.py --check   fetch and print the last days, change nothing
    python3 etf_sync.py           fetch and save to GitHub (only when the numbers changed)
"""
import argparse, base64, configparser, datetime as dt, io, json, os, re, sys, time, urllib.error, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SOSO_URL = os.environ.get("SOSO_URL", "https://api.sosovalue.xyz/openapi/v2/etf/historicalInflowChart")
FARSIDE_URL = "https://farside.co.uk/bitcoin-etf-flow-all-data/"
GITHUB_API = os.environ.get("GITHUB_API", "https://api.github.com")


def log(*a):
    print(dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"), *a, flush=True)


def http(url, data=None, headers=None, method=None, timeout=60, tries=4):
    """One request with retries: unstable connections reset or time out, or cut a request short (GitHub then
    answers 400 "malformed request"). Waits 5, 15, 30 s between tries."""
    last = None
    for n in range(tries):
        if n:
            time.sleep((5, 15, 30)[min(n - 1, 2)])
        req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            body = e.read()
            if e.code in (400, 429, 500, 502, 503, 504) and n < tries - 1 and (e.code != 400 or b"malformed" in body):
                log(f"   HTTP {e.code}, retrying ({n + 1}/{tries - 1})")
                last = e
                continue
            raise urllib.error.HTTPError(e.url, e.code, e.msg, e.hdrs, io.BytesIO(body))
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
            last = e
            if n < tries - 1:
                log(f"   {getattr(e, 'reason', e)}, retrying ({n + 1}/{tries - 1})")
    raise last


def soso_rows(key):
    body = json.dumps({"type": "us-btc-spot"}).encode()
    st, raw = http(SOSO_URL, body, {"Content-Type": "application/json", "Accept": "application/json", "x-soso-api-key": key}, "POST")
    j = json.loads(raw)
    data = j.get("data")
    if isinstance(data, dict):
        data = data.get("list") or data.get("data")
    if not isinstance(data, list) or not data:
        raise RuntimeError(f"SoSoValue answered without rows: {str(j)[:200]}")
    rows = []
    for x in data:
        v = x.get("totalNetInflow", x.get("total_net_inflow", x.get("netInflow")))
        d = str(x.get("date", ""))[:10]
        if v is None or not re.match(r"^\d{4}-\d{2}-\d{2}$", d):
            continue
        rows.append({"date": d, "netInflowUSD": round(float(v), 2)})
    return rows


def farside_rows():
    st, raw = http(FARSIDE_URL, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"})
    html = raw.decode("utf-8", "replace")
    rows = []
    for tr in re.findall(r"<tr[\s\S]*?</tr>", html, re.I):
        cells = [re.sub(r"<[^>]+>", "", c).replace("&nbsp;", " ").replace(",", "").strip() for c in re.findall(r"<t[dh][\s\S]*?</t[dh]>", tr, re.I)]
        if len(cells) < 3 or not re.match(r"^\d{1,2} [A-Z][a-z]{2} \d{4}$", cells[0]):
            continue
        m = re.match(r"^(\()?(-)?([\d.]+)\)?$", cells[-1])
        if not m:
            continue
        v = float(m.group(3)) * (-1 if (m.group(1) or m.group(2)) else 1) * 1e6
        rows.append({"date": dt.datetime.strptime(cells[0], "%d %b %Y").strftime("%Y-%m-%d"), "netInflowUSD": round(v, 2)})
    if not rows:
        raise RuntimeError("Farside page loaded but no rows were found")
    return rows


def gh(token, method, path, payload=None):
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "addis4h-etf-sync"}
    data = json.dumps(payload).encode() if payload is not None else None
    if data:
        headers["Content-Type"] = "application/json"
    try:
        st, raw = http(GITHUB_API + path, data, headers, method)
        return st, json.loads(raw or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true", help="fetch and print only, do not save to GitHub")
    ap.add_argument("--config", default=os.path.join(HERE, "etf_sync.ini"))
    a = ap.parse_args()

    cfg = configparser.ConfigParser()
    if not cfg.read(a.config):
        sys.exit(f"Settings file not found: {a.config}  (copy etf_sync.example.ini to etf_sync.ini and fill it in)")
    c = cfg["sync"]
    key, token = c.get("soso_api_key", "").strip(), c.get("github_token", "").strip()
    repo, path = c.get("repo", "addiserp/signal-dashboard").strip(), c.get("path", "grade/etf-flows.json").strip()

    rows, source = [], None
    if key:
        try:
            rows, source = soso_rows(key), "SoSoValue"
        except Exception as e:
            log("SoSoValue failed:", e)
    if not rows:
        try:
            rows, source = farside_rows(), "Farside"
        except Exception as e:
            log("Farside failed:", e)
    if not rows:
        log("No ETF data from any source — nothing saved.")
        return 1
    rows = sorted({r["date"]: r for r in rows}.values(), key=lambda r: r["date"])[-400:]
    last5 = rows[-5:]
    log(f"{source}: {len(rows)} days, latest {rows[-1]['date']}; last 5 days total {sum(r['netInflowUSD'] for r in last5) / 1e6:+,.1f} $M")
    for r in last5:
        log(f"   {r['date']}  {r['netInflowUSD'] / 1e6:+10,.1f} $M")
    if a.check:
        return 0
    if not token:
        sys.exit("github_token is empty in the settings file")

    doc = {"source": source, "latest": rows[-1]["date"], "rows": rows}
    st, cur = gh(token, "GET", f"/repos/{repo}/contents/{path}")
    sha = cur.get("sha") if st == 200 else None
    if st == 200:
        try:
            old = json.loads(base64.b64decode(cur["content"]))
            if old.get("rows") == rows:
                log("Unchanged on GitHub — nothing to save.")
                return 0
        except Exception:
            pass
    elif st not in (404,):
        log(f"GitHub read failed: HTTP {st} {cur.get('message', '')}")
        return 1
    doc["updated"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    text = json.dumps({k: v for k, v in doc.items() if k != "rows"})[:-1] + ', "rows": [\n' + ",\n".join(json.dumps(r) for r in rows) + "\n]}\n"
    content = base64.b64encode(text.encode()).decode()
    payload = {"message": f"grade: ETF flows to {rows[-1]['date']} ({source})", "content": content}
    if sha:
        payload["sha"] = sha
    log(f"Saving {path} to GitHub ({len(content) // 1024} KB)…")
    st, res = gh(token, "PUT", f"/repos/{repo}/contents/{path}", payload)
    if st in (200, 201):
        log(f"Saved {path} on GitHub — the grade workflow will re-score now.")
        return 0
    log(f"GitHub save failed: HTTP {st} {res.get('message', '')}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
