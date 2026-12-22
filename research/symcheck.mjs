// which symbols have Binance USDT-M futures (or spot) candles, and since when
const F = "NVDA TSLA AAPL AMZN MSFT META GOOGL AMD NFLX PLTR COIN HOOD MSTR INTC MU SPCX AVGO TSM ORCL BABA CRCL SPY QQQ IWM EWJ XAU XAG XPT XPD CL BZ NATGAS NG COPPER HG HYPE SOL BNB XRP DOGE ADA LINK AVAX SUI LTC NEAR EUR GBP JPY".split(" ");
for (const s of F) {
  const x = await (await fetch(`https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?delimiter=/&prefix=data/futures/um/daily/klines/${s}USDT/4h/&max-keys=2`)).text(), first = (x.match(/4h-(\d{4}-\d\d-\d\d)\.zip/) || [])[1];
  let last = "-"; for (let d = 1; d < 6 && last === "-"; d++) { const day = new Date(Date.now() - d * 864e5).toISOString().slice(0, 10); const r = await fetch(`https://data.binance.vision/data/futures/um/daily/klines/${s}USDT/4h/${s}USDT-4h-${day}.zip`, { method: "HEAD" }); if (r.ok) last = day; }
  const sp = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${s}USDT&interval=4h&limit=1`); console.log("SYM", s, "futures", first || "none", "->", last, "| spot", sp.ok ? "yes" : "no");
}
