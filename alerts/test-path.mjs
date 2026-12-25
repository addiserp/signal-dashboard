// one random 1H price path, also grouped into 4H and 1D candles, so the Second entry signal sees matching data (tests only)
export function path(seed, now, hours = 4100) {
  const t0 = Math.floor(now / 3600) * 3600 - (hours - 1) * 3600, out = []; let s = seed, p = 200, drift = 0; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < hours; i++) { if (i % 40 === 0) drift = (r() - 0.5) * 0.003; const o = p; p *= 1 + drift + (r() - 0.5) * 0.012; out.push({ t: t0 + i * 3600, o, h: Math.max(o, p) * (1 + r() * 0.002), l: Math.min(o, p) * (1 - r() * 0.002), c: p, v: 1000 + r() * 1000 }); }
  return out;
}
export function group(h, sec) { const m = new Map(); for (const x of h) { const t = Math.floor(x.t / sec) * sec, g = m.get(t); if (!g) m.set(t, { ...x, t }); else { g.h = Math.max(g.h, x.h); g.l = Math.min(g.l, x.l); g.c = x.c; g.v += x.v; } } return [...m.values()].slice(1); }
