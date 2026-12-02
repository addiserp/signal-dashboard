// ================= Grade view (Daily Market Grade for Bitcoin) =================
// Live inputs come from the browser (Binance, Alternative.me, DefiLlama); macro / ETF / MVRV / events and the
// day-by-day history come from the daily GitHub job (docs/grade-inputs.json, docs/grade-history.json).
const GR_RAW = "https://raw.githubusercontent.com/addiserp/signal-dashboard/main/docs/";
const GR_COLORS = { A: "#16a34a", B: "#4ade80", C: "#94a3b8", D: "#f59e0b", F: "#ef4444" };
let grState = { at: 0, busy: false, res: null, hist: [], server: null, errors: {}, chart: null, open: {} };

async function grJSON(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
async function grServerFile(name) {
  const bust = "?h=" + Math.floor(Date.now() / 3600e3);
  try { return await grJSON(GR_RAW + name + bust); }
  catch (e) { try { return await grJSON(name + bust); } catch { return null; } }
}

// one shared computation (5-minute cache) for the Grade tab and the live screen
let grPromise = null;
function grCompute(force) {
  if (!force && grState.res && Date.now() - grState.at < 5 * 60e3) return Promise.resolve(grState);
  if (grPromise) return grPromise;
  grPromise = (async () => {
    const [live, server, hist] = await Promise.all([GradeCore.collect(grJSON), grServerFile("grade-inputs.json"), grServerFile("grade-history.json")]);
    const I = GradeCore.merge(live.inputs, server);
    grState.res = GradeCore.score(I);
    grState.inputs = I; grState.server = server; grState.hist = Array.isArray(hist) ? hist : []; grState.errors = live.errors;
    grState.at = Date.now();
    return grState;
  })().finally(() => { grPromise = null; });
  return grPromise;
}
// 7-day change against the stored history (null when that day is missing)
function grChange7() {
  const r = grState.res; if (!r || !r.date) return null;
  const d7 = new Date(Date.parse(r.date) - 7 * 86400e3).toISOString().slice(0, 10);
  const h7 = grState.hist.find((h) => h.date === d7);
  return h7 ? r.score - h7.score : null;
}

async function grLoad(force) {
  if (grState.busy) return;
  grState.busy = true;
  const msg = document.getElementById("grMsg");
  if (!grState.res) { msg.className = "msg"; msg.textContent = "Loading the grade inputs…"; }
  try { await grCompute(force); grRender(); }
  catch (e) { msg.className = "msg err"; msg.textContent = "Could not compute the grade: " + e.message; }
  finally { grState.busy = false; }
}

function grBand(score) { return GradeCore.BANDS.find((b) => score >= b.min); }

function grRender() {
  const r = grState.res; if (!r) return;
  const I = grState.inputs, hist = grState.hist;
  const col = GR_COLORS[r.letter];
  // 7-day change against the stored history
  const d7 = r.date ? new Date(Date.parse(r.date) - 7 * 86400e3).toISOString().slice(0, 10) : null;
  const h7 = hist.find((h) => h.date === d7);
  const chg = h7 ? r.score - h7.score : null;
  const moved = h7 ? r.parts.map((p) => ({ p, d: Math.round(p.score) - (h7.parts[p.key] ?? Math.round(p.score)) }))
    .sort((a, b) => Math.abs(b.d) * b.p.weight - Math.abs(a.d) * a.p.weight)[0] : null;

  document.getElementById("grScore").innerHTML =
    `<div class="gr-ring" style="--p:${r.score};--c:${col}"><b>${r.score}</b><small>/ 100</small></div>
     <div class="gr-head">
       <div><span class="gr-letter" style="background:${col}">${r.letter}</span> <span class="gr-label">${r.label}</span></div>
       <div class="gr-use">${r.use}</div>
       <div class="gr-meta">
         <span>7-day change <b class="${chg > 0 ? "up" : chg < 0 ? "down" : ""}">${chg === null ? "—" : (chg > 0 ? "+" : "") + chg}</b></span>
         ${moved && moved.d ? `<span>Moved most: <b>${moved.p.name}</b> ${moved.d > 0 ? "+" : ""}${moved.d}</span>` : ""}
         <span>Daily close ${r.date || "—"} · BTC ${I.price ? "$" + Math.round(I.price).toLocaleString("en-US") : "—"}</span>
       </div>
       ${r.unknown ? `<div class="gr-warn">${r.unknown} input${r.unknown > 1 ? "s" : ""} without data score half points — see the rows marked “no data”.</div>` : ""}
     </div>`;

  // parts table
  const rows = r.parts.map((p) => {
    const pc = grBand(Math.round(p.score)).letter;
    const items = p.items.map((x) => `<tr class="gr-item"><td>${x.label}${x.known ? "" : ' <span class="gr-nd">no data</span>'}</td><td>${x.value ?? "—"}</td><td class="r">${Math.round(x.pts)} / ${x.max}</td></tr>`).join("");
    return `<tbody class="gr-part${grState.open[p.key] ? " open" : ""}" data-k="${p.key}">
      <tr class="gr-prow"><td><span class="gr-caret">▸</span> ${p.name}</td><td>${p.weight}%</td>
        <td><div class="gr-bar"><i style="width:${p.score}%;background:${GR_COLORS[pc]}"></i></div><span class="gr-ps">${Math.round(p.score)}</span></td>
        <td class="r">${p.weighted.toFixed(2)}</td></tr>
      <tr class="gr-items"><td colspan="4"><table class="gr-sub"><tbody>${items}</tbody></table></td></tr></tbody>`;
  }).join("");
  document.getElementById("grParts").innerHTML =
    `<table class="tt gr-tbl"><thead><tr><th>Part</th><th>Weight</th><th>Score</th><th class="r">Points</th></tr></thead>${rows}
     <tfoot><tr><td><b>Total</b></td><td>100%</td><td></td><td class="r"><b>${r.exact.toFixed(2)}</b></td></tr></tfoot></table>`;
  document.querySelectorAll("#grParts .gr-prow").forEach((tr) => tr.onclick = () => {
    const tb = tr.parentElement, k = tb.dataset.k; grState.open[k] = !grState.open[k]; tb.classList.toggle("open", grState.open[k]);
  });

  // sources and freshness
  const S = grState.server, errs = Object.keys(grState.errors);
  const src = S ? Object.entries(S.sources || {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(" · ") : "";
  document.getElementById("grSrc").innerHTML =
    `Live from this device: Binance (candles, funding, open interest), Alternative.me (Fear &amp; Greed), DefiLlama (stablecoins)${errs.length ? ` — <span class="bear">failed: ${errs.join(", ")}</span>` : ""}.<br>` +
    (S ? `Daily job (updated ${new Date(S.updated).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}): ${src || "no sources"}.`
       : `<span class="bear">The daily job's file is not available yet</span> — macro, ETF flows, MVRV and events score half points until the "Daily Market Grade data" workflow has run.`) +
    `<br>Hand-entered values live in <code>grade/manual.json</code> on GitHub. Not financial advice.`;
  const msg = document.getElementById("grMsg");
  msg.className = "msg"; msg.textContent = `Updated ${new Date(grState.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · refreshes every 5 minutes`;

  grChart();
}

function grChart() {
  const el = document.getElementById("grChart");
  const hist = grState.hist.slice();
  const r = grState.res;
  if (r && r.date && !hist.some((h) => h.date === r.date)) hist.push({ date: r.date, score: r.score, price: Math.round(grState.inputs.price || 0) });
  else if (r && r.date) hist[hist.findIndex((h) => h.date === r.date)] = { ...hist.find((h) => h.date === r.date), score: r.score };
  document.getElementById("grChartEmpty").hidden = hist.length > 1;
  if (typeof LightweightCharts === "undefined" || hist.length < 2) return;
  if (!grState.chart) {
    grState.chart = LightweightCharts.createChart(el, {
      layout: { background: { color: "transparent" }, textColor: "#8a93a6" }, grid: { vertLines: { color: "#1f2533" }, horzLines: { color: "#1f2533" } },
      rightPriceScale: { borderColor: "#262d3a", scaleMargins: { top: 0.04, bottom: 0.04 } }, leftPriceScale: { visible: true, borderColor: "#262d3a" }, timeScale: { borderColor: "#262d3a" },
      autoSize: true,
    });
    grState.price = grState.chart.addLineSeries({ priceScaleId: "left", color: "rgba(138,147,166,.55)", lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
      priceFormat: { type: "price", precision: 0, minMove: 1 } });
    grState.line = grState.chart.addLineSeries({ color: "#4c8dff", lineWidth: 2, priceLineVisible: false, title: "Grade",
      priceFormat: { type: "price", precision: 0, minMove: 1 },
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) });
    [[80, "#16a34a"], [60, "#4ade80"], [40, "#94a3b8"], [20, "#f59e0b"]].forEach(([v, c]) =>
      grState.line.createPriceLine({ price: v, color: c, lineWidth: 1, lineStyle: 2, axisLabelVisible: false }));
  }
  const t = (d) => Math.floor(Date.parse(d) / 1000);
  grState.line.setData(hist.map((h) => ({ time: t(h.date), value: h.score, color: GR_COLORS[grBand(h.score).letter] })));
  grState.price.setData(hist.filter((h) => h.price).map((h) => ({ time: t(h.date), value: h.price })));
  grState.chart.timeScale().fitContent();
}
