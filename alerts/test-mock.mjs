// preload for alerts/test.mjs: replaces fetch with fake Binance candles and a fake Telegram (no network, nothing is sent)
import { appendFileSync } from "node:fs"; import { path, group } from "./test-path.mjs";
const E = process.env, now = Math.floor(Date.now() / 1000), json = (o, status = 200) => new Response(JSON.stringify(o), { status });
function series(sec, n) {       // a slow downtrend that ends in a fast fall: gives a short on the coins that may sell
  const t0 = Math.floor(now / sec) * sec - (n - 1) * sec, out = []; let seed = +(E.SEED || 5), p = 200;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) { const left = (n - 1 - i) * sec / 14400, o = p; p *= 1 + (r() - 0.5) * 0.012 - (left < +(E.FALL || 14) ? 0.012 * sec / 14400 : 0.0002 * sec / 14400); out.push([(t0 + i * sec) * 1000, o, Math.max(o, p) * 1.002, Math.min(o, p) * 0.998, p, (left < +(E.FALL || 14) ? 3000 : 1000) + r() * 100]); }
  return out;
}
let calls = 0;
globalThis.fetch = async (url, o) => {
  url = String(url);
  if (/telegram/.test(url)) {
    calls++;
    if (E.TG === "down" || (E.TG === "flaky" && calls % 2)) throw new TypeError("fetch failed");
    if (/getMe/.test(url)) return json({ ok: true, result: { username: "testbot" } });
    const b = JSON.parse(o.body);
    if (E.TG === "blocked" && b.chat_id === "222") return json({ ok: false, description: "Forbidden: bot was blocked by the user" }, 403);
    if (E.TG === "one-drops" && b.chat_id === "222") throw new TypeError("fetch failed");
    appendFileSync(E.SENT, JSON.stringify([b.chat_id, b.text]) + "\n");
    return json({ ok: true, result: {} });
  }
  if (E.SEEDPATH) {      // matching 1H, 4H and 1D candles from one path
    const h = path(+E.SEEDPATH, now), iv = /interval=(\w+)/.exec(url)[1], end = +(/endTime=(\d+)/.exec(url) || [0, 9e15])[1], all = iv === "1h" ? h : group(h, iv === "4h" ? 14400 : 86400), d = all.filter((x) => x.t * 1000 <= end).slice(-1000);
    if (E.CRASH && iv === "1h" && end > 8e15) { const x = d[d.length - 1]; x.l = x.o * 0.5; x.h = x.o * 1.5; }
    return json(d.map((x) => [x.t * 1000, x.o, x.h, x.l, x.c, x.v]));
  }
  if (/interval=1h/.test(url)) return json(series(3600, 1000));
  const d = series(/interval=1d/.test(url) ? 86400 : 14400, /interval=1d/.test(url) ? 499 : 1000);
  if (E.SPIKE && !/interval=1d/.test(url)) { const x = d[d.length - 1]; x[2] = x[1] * 1.6; x[4] = x[1] * 1.05; }      // the open candle shoots up through every short's stop
  return json(d);
};
