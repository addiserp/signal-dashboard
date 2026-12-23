// Research deck: new and existing AI / quantum crypto projects, rated by safety checks. Runs daily on GitHub, writes docs/research.json.
// Sources: Binance Alpha token list, CoinGecko (categories, project pages), news feeds of trusted publishers. No predictions: a check is passed, failed or unknown.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const OUT = "docs/research.json", DAY = 864e5, NEW_DAYS = 180, now = Date.now(), t0 = Date.now(), LIMIT = 28 * 60e3, CACHE = "projects/cache.json";
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), late = () => Date.now() - t0 > LIMIT;
const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {}, notes = JSON.parse(readFileSync("projects/notes.json", "utf8")), cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : { seen: prev.seen || {}, pages: {} }, seen = cache.seen, pages = cache.pages, warn = [];
async function get(u, { json = true, tries = 5, gap = 2000 } = {}) {
  for (let a = 1; ; a++) {
    let st = 0;
    try { const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(25000) }); st = r.status; if (r.ok) return json ? await r.json() : await r.text(); if (st === 404) return null; } catch (e) { st = e.message; }
    if (a >= tries) throw new Error(`${st} ${u.slice(0, 90)}`);
    await wait(st === 429 ? 25000 : gap * a);
  }
}
let last = 0; const cg = async (p, o) => { await wait(Math.max(0, last + 7500 - Date.now())); try { return await get("https://api.coingecko.com/api/v3/" + p, o); } finally { last = Date.now(); } };
const N = (x) => { const v = parseFloat(x); return isFinite(v) ? v : null; }, sig = (x) => x == null ? null : +Number(x).toPrecision(5);
const url = (u) => /^https:\/\/[^\s"'<>]+$/.test(u || "") ? u : null;

// ---------- 1. the candidates ----------
const alpha = (await get("https://www.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/cex/alpha/all/token/list")).data;
if (!Array.isArray(alpha) || alpha.length < 50) throw new Error("Binance Alpha list is empty");
const coins = {};      // coingecko id -> market row + themes
for (const [c, theme, pages] of [["quantum-resistant", "Quantum", 1], ["artificial-intelligence", "AI", 5], ["ai-agents", "AI", 3]])
  for (let p = 1; p <= pages; p++) { const x = await cg(`coins/markets?vs_currency=usd&category=${c}&per_page=250&page=${p}&price_change_percentage=7d,30d`); for (const q of x) { const o = coins[q.id] = coins[q.id] || { ...q, themes: [] }; if (!o.themes.includes(theme)) o.themes.push(theme); } if (x.length < 250) break; }
const MEME = /meme|inu\b|\bcat\b|doge|pepe|elon|trump/i, byContract = {};
for (const c of await cg("coins/list?include_platform=true")) for (const a of Object.values(c.platforms || {})) if (a) byContract[a.toLowerCase()] = c.id;
const P = {};
for (const x of alpha) {
  const id = byContract[(x.contractAddress || "").toLowerCase()], c = coins[id];
  if (!c || !x.listingTime || MEME.test(x.name)) continue;
  const o = P[id]; if (o && o.listed <= x.listingTime) continue;      // several chains: the first listing counts
  P[id] = { key: "a:" + x.alphaId, id, listed: x.listingTime, chain: x.chainName, liq: N(x.liquidity), holders: N(x.holders), removed: !!x.offline && !x.listingCex, alpha: true, contract: x.contractAddress };
}
for (const c of Object.values(coins)) if (!P[c.id] && !MEME.test(c.name) && !/bridged|wrapped|staked/i.test(c.name)) P[c.id] = { key: "c:" + c.id, id: c.id, alpha: false };
for (const o of Object.values(P)) { const c = coins[o.id]; Object.assign(o, { sym: c.symbol.toUpperCase(), name: c.name, themes: c.themes, price: c.current_price, ch7: c.price_change_percentage_7d_in_currency, ch30: c.price_change_percentage_30d_in_currency, mc: c.market_cap || null, fdv: c.fully_diluted_valuation || null, vol: c.total_volume, high: c.ath, rank: c.market_cap_rank }); }

// ---------- 2. how old is each project? (first price CoinGecko has; asked once, then remembered) ----------
const fresh = (o) => o.listed && now - o.listed <= NEW_DAYS * DAY ? 1 : 0;      // new on Binance Alpha: ask these first
const needAge = Object.values(P).filter((o) => !seen[o.id] && o.vol >= 100e3 && o.mc >= 1e6 && !(o.rank && o.rank <= 150)).sort((a, b) => fresh(b) - fresh(a) || b.themes.includes("Quantum") - a.themes.includes("Quantum") || b.vol - a.vol);
let asked = 0;
for (const o of needAge.slice(0, +(process.env.AGES || 90))) { if (Date.now() - t0 > LIMIT * 0.5) break; try { const x = await cg(`coins/${o.id}/market_chart?vs_currency=usd&days=365&interval=daily`, { tries: 2 }); if (x && x.prices && x.prices.length) { const f = x.prices[0][0]; seen[o.id] = now - f > 360 * DAY ? 1 : f; asked++; } } catch (e) { warn.push("age " + o.id); } }
for (const o of Object.values(P)) { const s = seen[o.id]; o.first = s ? (s === 1 ? 1 : s) : o.rank && o.rank <= 150 && !o.listed ? 1 : null; if (o.first && o.listed) o.first = Math.min(o.first, o.listed); else if (!o.first && o.listed && now - o.listed > NEW_DAYS * DAY) o.first = 1; }
const all = Object.values(P).filter((o) => o.price > 0 && o.first), isNew = (o) => now - o.first <= NEW_DAYS * DAY;

// ---------- 3. trusted news ----------
const TRUST = /^(Bloomberg|Bloomberg\.com|Reuters|CNBC|Financial Times|The Wall Street Journal|WSJ|Forbes|Fortune|CoinDesk|The Block|Decrypt|Cointelegraph|Blockworks|DL News|The Defiant|Bitcoin Magazine|Binance|Coinbase|MIT Technology Review|Ars Technica|The Verge|TechCrunch|WIRED|Wired)$/i;
const un = (s) => (s || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;|&#8217;|&rsquo;/g, "'").replace(/&quot;|&#822[01];/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const rss = (t, src) => (t.match(/<item[\s>][\s\S]*?<\/item>/g) || []).map((x) => { const g = (k) => un((x.match(new RegExp(`<${k}[^>]*>([\\s\\S]*?)</${k}>`)) || [])[1]); let title = g("title"); const from = src || g("source"); if (!src && from) title = title.replace(new RegExp(`\\s+-\\s+${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), ""); return { title: title.slice(0, 180), link: url(g("link")), at: Date.parse(g("pubDate")) || 0, src: from }; }).filter((n) => n.link && n.title && n.at > now - 45 * DAY && n.at < now + DAY);
const feed = async (u, src) => { try { return rss(await get(u, { json: false, tries: 3 }), src); } catch (e) { warn.push("feed " + (src || "news search")); return []; } };
const gn = (q, d) => feed(`https://news.google.com/rss/search?q=${encodeURIComponent(q + ` when:${d}d`)}&hl=en-US&gl=US&ceid=US:en`);
const AIQ = /\bAI\b|artificial intelligence|agentic|\bagents?\b|quantum|post-quantum/i, CR = /crypto|bitcoin|\bBTC\b|ethereum|token|blockchain|zcash|web3|defi|stablecoin|coinbase|binance/i;
let news = [];
for (const [u, s] of [["https://feeds.bloomberg.com/crypto/news.rss", "Bloomberg"], ["https://feeds.bloomberg.com/technology/news.rss", "Bloomberg"], ["https://www.theblock.co/rss.xml", "The Block"], ["https://decrypt.co/feed", "Decrypt"], ["https://cointelegraph.com/rss", "Cointelegraph"]]) news.push(...await feed(u, s));
const report = (await gn("site:binance.com/en/research", 45)).filter((n) => /binance/i.test(n.src)).map((n) => ({ ...n, src: "Binance Research" }));
news.push(...(await gn("quantum resistant crypto", 14)).filter((n) => TRUST.test(n.src)), ...(await gn("AI crypto token project", 14)).filter((n) => TRUST.test(n.src)), ...(await gn("Bloomberg crypto quantum OR AI", 14)).filter((n) => /bloomberg/i.test(n.src)));
const uniq = (a) => { const k = new Set(); return a.filter((n) => { const q = n.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60); return !k.has(q) && k.add(q); }); };
news = uniq(news.filter((n) => AIQ.test(n.title) && CR.test(n.title)).sort((a, b) => b.at - a.at)).slice(0, 24); news = uniq([...report.sort((a, b) => b.at - a.at).slice(0, 5), ...news]);

// ---------- 4. the checks ----------
function rate(o) {
  const k = o.d || {}, C = [
    ["sell", "Easy to sell", o.alpha && o.liq != null && o.vol < 5e6 ? o.liq >= 5e5 : o.vol >= 5e5, o.alpha && o.liq != null && o.vol < 5e6 ? `$${(o.liq / 1e6).toFixed(2)}M in the trading pool` : `$${(o.vol / 1e6).toFixed(2)}M traded a day`],
    ["volume", "Normal trading", o.mc && o.vol ? o.vol >= 25e4 && o.vol <= o.mc : null, o.mc ? `daily volume is ${(o.vol / o.mc * 100).toFixed(0)}% of its value` : ""],
    ["unlocked", "Few locked coins", o.mc && o.fdv ? o.mc / o.fdv >= 0.3 : null, o.mc && o.fdv ? `${Math.min(100, o.mc / o.fdv * 100).toFixed(0)}% of all coins are on the market` : ""],
    ["holders", "Many holders", o.holders != null ? o.holders >= 5000 : null, o.holders != null ? `${o.holders.toLocaleString("en-US")} wallets` : ""],
    ["code", "Active public code", k.ok ? !!(k.github && (k.commits == null || k.commits > 0)) : null, k.github ? (k.commits != null ? `${k.commits} code changes in 4 weeks` : "code is public, activity unknown") : k.ok ? "no public code found" : ""],
    ["official", "Official website and X", k.ok ? !!(k.site && k.x) : null, k.x ? "@" + k.x : ""],
    ["price", "Price has held up", o.high ? o.price / o.high >= 0.3 : null, o.high ? `${((1 - Math.min(1, o.price / o.high)) * 100).toFixed(0)}% below its high` : ""],
    ["press", "Trusted news in 30 days", o.press ? o.press.length > 0 : null, o.press && o.press.length ? o.press[0].src : ""]];
  o.checks = C.map(([id, t, ok, why]) => ({ id, t, ok, why })); o.score = C.filter((c) => c[2]).length;
}
all.forEach(rate);
const liquid = (o) => (o.liq || 0) >= 2e5 || o.vol >= 2e5;
const pre = (a, n) => a.filter((o) => !o.removed && liquid(o)).sort((x, y) => y.score - x.score || y.vol - x.vol).slice(0, n), quota = (a, n) => { const q = pre(a.filter((o) => o.themes.includes("Quantum")), Math.ceil(n / 2)); return [...new Set([...q, ...pre(a, n)])].slice(0, n); };
const deckNew = quota(all.filter((o) => isNew(o) && o.mc >= 1e6), 24), deckOld = quota(all.filter((o) => !isNew(o) && o.mc >= 20e6), 24);
for (const o of [...deckNew, ...deckOld]) {
  if (late()) { warn.push("ran out of time for project pages"); break; }
  const old = pages[o.id]; if (old && now - old.at < 4 * DAY) o.d = old.d;
  else try { const x = await cg(`coins/${o.id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=true`, { tries: 3 }); if (x) { const L = x.links || {}, gh = url(((L.repos_url || {}).github || []).find(Boolean)); o.d = { ok: true, site: url((L.homepage || []).find(Boolean)), x: /^\w{1,20}$/.test(L.twitter_screen_name || "") ? L.twitter_screen_name : null, github: gh, commits: x.developer_data ? x.developer_data.commit_count_4_weeks : null, tags: (x.categories || []).filter((c) => /AI|Agent|DePIN|Quantum|Privacy|Layer|Data|Infrastructure|Robot|Compute|Zero Knowledge/i.test(c) && !/Ecosystem|Portfolio|Index|Coinbase|Binance|Launchpad|GMCI/i.test(c)).slice(0, 4) }; if (x) pages[o.id] = { at: now, d: o.d }; } } catch (e) { if (old) o.d = old.d; warn.push("page " + o.id); }
  try { const words = o.name.replace(/\(.*?\)/g, "").trim(), esc = words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); o.press = uniq((await gn(`"${words}" crypto`, 30)).filter((n) => TRUST.test(n.src) && new RegExp(`\\b${esc}\\b|\\$${o.sym}\\b|\\(${o.sym}\\)`, "i").test(n.title) && (CR.test(n.title.replace(new RegExp(esc, "i"), "")) || n.title.includes("$" + o.sym) || n.title.includes(`(${o.sym})`))).sort((a, b) => b.at - a.at)).slice(0, 3); } catch (e) { /* unknown */ }
  rate(o);
}
const order = (a) => a.sort((x, y) => y.score - x.score || y.vol - x.vol);
order(deckNew); order(deckOld);

// ---------- 5. the weekly five, recorded once a week and never changed afterwards ----------
const need = (o, id) => o.checks.find((c) => c.id === id).ok === true;
const five = deckNew.filter((o) => need(o, "sell") && need(o, "official") && o.score >= 4).slice(0, 5);
const d = new Date(now), monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - (d.getUTCDay() + 6) % 7)).toISOString().slice(0, 10), weeks = prev.weeks || [], btc = (await get("https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT")).price;
if (!weeks.some((w) => w.week === monday) && five.length && five.every((o) => o.d)) weeks.push({ week: monday, at: now, btc: +btc, picks: five.map((o) => ({ key: o.key, id: o.id, sym: o.sym, name: o.name, price: sig(o.price), score: o.score })) });
const px = {}, held = [...new Set(weeks.flatMap((w) => w.picks.map((p) => p.id)))];
for (let i = 0; i < held.length; i += 100) { const x = await cg(`simple/price?ids=${held.slice(i, i + 100).join(",")}&vs_currencies=usd`); for (const id in x) if (x[id].usd > 0) px[id] = sig(x[id].usd); }
for (const id of held) if (!px[id]) { px[id] = (prev.px || {})[id] || 0; warn.push("no price: " + id); }

const out = (o) => ({ id: o.id, key: o.key, sym: o.sym, name: o.name, themes: o.themes, tags: (o.d && o.d.tags) || [], chain: o.chain || null, since: o.first === 1 ? null : new Date(o.first).toISOString().slice(0, 10), alpha: o.alpha && !o.removed, price: sig(o.price), ch7: o.ch7 == null ? null : +o.ch7.toFixed(1), ch30: o.ch30 == null ? null : +o.ch30.toFixed(1), mc: Math.round(o.mc || 0), fdv: Math.round(o.fdv || 0), score: o.score, checks: o.checks, links: { site: o.d && o.d.site, x: o.d && o.d.x, github: o.d && o.d.github }, press: (o.press || []).map((n) => ({ title: n.title, link: n.link, src: n.src, at: n.at })), quantum: notes.quantum[o.id] || null });
if (deckNew.length + deckOld.length < 8) throw new Error("too few projects: keeping the old file");
writeFileSync(OUT, JSON.stringify({ updated: now, new: deckNew.map(out), old: deckOld.map(out), weeks, px, btc: +btc, news: news.map((n) => ({ title: n.title, link: n.link, src: n.src, at: n.at })), notes: { asOf: notes.asOf, source: notes.source, name: notes.sourceName }, warn }));
writeFileSync(CACHE, JSON.stringify(cache));
const show = (o) => `${o.score}/8 ${o.sym.padEnd(9)} ${o.name.slice(0, 26).padEnd(26)} ${o.themes.join("+").padEnd(10)} since ${o.first === 1 ? "old" : new Date(o.first).toISOString().slice(0, 10)} mc ${(o.mc / 1e6).toFixed(1)}M vol ${(o.vol / 1e6).toFixed(2)}M liq ${o.liq ? (o.liq / 1e6).toFixed(2) : "-"} ${o.checks.map((c) => c.ok == null ? "?" : c.ok ? "+" : "-").join("")} ${(o.d && o.d.tags || []).join("/")}`;
console.log("ages asked", asked, "of", needAge.length, "| known", Object.keys(seen).length, "| seconds", Math.round((Date.now() - t0) / 1000)); console.log("NEW"); deckNew.forEach((o) => console.log(show(o))); console.log("EXISTING"); deckOld.forEach((o) => console.log(show(o))); console.log("WEEK", JSON.stringify(weeks.at(-1))); console.log("NEWS"); news.forEach((n) => console.log(n.src, "|", new Date(n.at).toISOString().slice(0, 10), "|", n.title)); console.log("WARN", warn.join(", ") || "none", "| bytes", readFileSync(OUT).length);
