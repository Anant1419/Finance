/* ============================================================
   Finance Dashboard — front-end logic
   ============================================================ */

const ASSETS = {
  "Crypto": [
    { symbol: "BTC-USD", name: "Bitcoin" },
    { symbol: "ETH-USD", name: "Ethereum" },
    { symbol: "SOL-USD", name: "Solana" },
    { symbol: "XRP-USD", name: "XRP" },
    { symbol: "DOGE-USD", name: "Dogecoin" },
  ],
  "Fiat (FX)": [
    { symbol: "EURUSD=X", name: "Euro / USD" },
    { symbol: "GBPUSD=X", name: "Pound / USD" },
    { symbol: "USDJPY=X", name: "USD / Yen" },
    { symbol: "USDINR=X", name: "USD / Rupee" },
    { symbol: "AUDUSD=X", name: "Aussie / USD" },
  ],
  "Indexes & Funds": [
    { symbol: "^GSPC", name: "S&P 500" },
    { symbol: "^IXIC", name: "Nasdaq" },
    { symbol: "^DJI", name: "Dow Jones" },
    { symbol: "VOO", name: "Vanguard S&P 500" },
    { symbol: "VTI", name: "Vanguard Total Mkt" },
  ],
};

const REFRESH_MS = 30_000; // quote auto-refresh cadence

const state = {
  symbol: "BTC-USD",
  name: "Bitcoin",
  range: "1M",
  currency: "USD",
  showSMA: true,
  candles: [],
};

// ---- Lightweight Charts handles ----
let chart, candleSeries, volumeSeries, sma20Series, sma50Series;
// ---- Chart.js handles ----
let returnsChart, distChart;

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */
function fmtPrice(v, currency = "USD") {
  if (v == null || isNaN(v)) return "—";
  const abs = Math.abs(v);
  const digits = abs >= 1000 ? 2 : abs >= 1 ? 2 : 4;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(v);
  } catch {
    return v.toFixed(digits);
  }
}
function fmtPct(v) {
  if (v == null || isNaN(v)) return "—";
  return (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
}
function fmtCompact(v) {
  if (v == null || isNaN(v)) return "—";
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(v);
}

/* ------------------------------------------------------------------ */
/* Chart setup                                                         */
/* ------------------------------------------------------------------ */
function setupPriceChart() {
  const el = document.getElementById("price-chart");
  chart = LightweightCharts.createChart(el, {
    layout: { background: { color: "transparent" }, textColor: "#7d8597" },
    grid: { vertLines: { color: "#1c2230" }, horzLines: { color: "#1c2230" } },
    rightPriceScale: { borderColor: "#232a3a" },
    timeScale: { borderColor: "#232a3a", timeVisible: true, secondsVisible: false },
    crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
    autoSize: true,
  });

  candleSeries = chart.addCandlestickSeries({
    upColor: "#26a69a", downColor: "#ef5350",
    borderUpColor: "#26a69a", borderDownColor: "#ef5350",
    wickUpColor: "#26a69a", wickDownColor: "#ef5350",
  });

  volumeSeries = chart.addHistogramSeries({
    priceFormat: { type: "volume" },
    priceScaleId: "vol",
  });
  chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

  sma20Series = chart.addLineSeries({ color: "#f5b041", lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
  sma50Series = chart.addLineSeries({ color: "#a569bd", lineWidth: 2, priceLineVisible: false, lastValueVisible: false });

  window.addEventListener("resize", () => chart && chart.timeScale().fitContent());
}

function sma(closes, period) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i].value;
    if (i >= period) sum -= closes[i - period].value;
    if (i >= period - 1) out.push({ time: closes[i].time, value: sum / period });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Data loading                                                        */
/* ------------------------------------------------------------------ */
async function loadHistory() {
  const content = document.querySelector(".content");
  content.classList.add("loading");
  try {
    const res = await fetch(`/api/history?symbol=${encodeURIComponent(state.symbol)}&range=${state.range}`);
    const data = await res.json();
    if (data.error) {
      console.warn(data.error);
      return;
    }
    state.currency = data.currency || "USD";
    state.candles = data.candles;

    candleSeries.setData(data.candles);
    volumeSeries.setData(data.volume);
    updateSMA(data.closes);
    chart.timeScale().fitContent();

    renderAnalytics(data.candles);
  } catch (e) {
    console.error("history load failed", e);
  } finally {
    content.classList.remove("loading");
  }
}

function updateSMA(closes) {
  if (state.showSMA && closes.length > 50) {
    sma20Series.setData(sma(closes, 20));
    sma50Series.setData(sma(closes, 50));
  } else {
    sma20Series.setData([]);
    sma50Series.setData([]);
  }
}

/* ------------------------------------------------------------------ */
/* Analytics: returns, distribution, stats                             */
/* ------------------------------------------------------------------ */
function renderAnalytics(candles) {
  if (!candles.length) return;

  // Daily (period) returns from close-to-close.
  const rets = [];
  for (let i = 1; i < candles.length; i++) {
    const r = (candles[i].close / candles[i - 1].close - 1) * 100;
    rets.push({ time: candles[i].time, value: r });
  }

  drawReturnsChart(rets);
  drawDistChart(rets.map((r) => r.value));
  drawStats(candles, rets.map((r) => r.value));
}

function drawReturnsChart(rets) {
  const ctx = document.getElementById("returns-chart");
  const labels = rets.map((r) => new Date(r.time * 1000).toLocaleDateString());
  const values = rets.map((r) => r.value);
  const colors = values.map((v) => (v >= 0 ? "#26a69a" : "#ef5350"));

  if (returnsChart) returnsChart.destroy();
  returnsChart = new Chart(ctx, {
    type: "bar",
    data: { labels, datasets: [{ data: values, backgroundColor: colors, borderWidth: 0 }] },
    options: baseChartOpts({ yLabel: "%" }),
  });
}

function drawDistChart(values) {
  // Histogram of returns into fixed buckets.
  const bins = 21;
  const max = Math.max(...values.map(Math.abs), 1);
  const edges = [];
  const counts = new Array(bins).fill(0);
  const step = (2 * max) / bins;
  for (let i = 0; i <= bins; i++) edges.push(-max + i * step);
  values.forEach((v) => {
    let idx = Math.floor((v + max) / step);
    idx = Math.max(0, Math.min(bins - 1, idx));
    counts[idx]++;
  });
  const labels = edges.slice(0, bins).map((e) => e.toFixed(1));
  const colors = edges.slice(0, bins).map((e) => (e >= 0 ? "#26a69a" : "#ef5350"));

  const ctx = document.getElementById("dist-chart");
  if (distChart) distChart.destroy();
  distChart = new Chart(ctx, {
    type: "bar",
    data: { labels, datasets: [{ data: counts, backgroundColor: colors, borderWidth: 0 }] },
    options: baseChartOpts({ yLabel: "count", xLabel: "% return" }),
  });
}

function baseChartOpts({ yLabel = "", xLabel = "" } = {}) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false }, tooltip: { intersect: false, mode: "index" } },
    scales: {
      x: {
        ticks: { color: "#7d8597", maxTicksLimit: 8, font: { size: 10 } },
        grid: { color: "#1c2230" },
        title: { display: !!xLabel, text: xLabel, color: "#7d8597" },
      },
      y: {
        ticks: { color: "#7d8597", font: { size: 10 } },
        grid: { color: "#1c2230" },
        title: { display: !!yLabel, text: yLabel, color: "#7d8597" },
      },
    },
  };
}

function drawStats(candles, rets) {
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const first = closes[0];
  const last = closes[closes.length - 1];

  const periodChange = (last / first - 1) * 100;
  const hi = Math.max(...highs);
  const lo = Math.min(...lows);

  // Volatility = stddev of period returns (in %).
  const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length || 1);
  const vol = Math.sqrt(variance);

  // Max drawdown over the window.
  let peak = closes[0], maxDD = 0;
  for (const c of closes) {
    if (c > peak) peak = c;
    const dd = (c / peak - 1) * 100;
    if (dd < maxDD) maxDD = dd;
  }

  const rows = [
    ["Period change", fmtPct(periodChange), periodChange >= 0 ? "up" : "down"],
    ["Period high", fmtPrice(hi, state.currency)],
    ["Period low", fmtPrice(lo, state.currency)],
    ["Volatility (σ/step)", vol.toFixed(2) + "%"],
    ["Max drawdown", fmtPct(maxDD), "down"],
    ["Best step", fmtPct(Math.max(...rets)), "up"],
    ["Worst step", fmtPct(Math.min(...rets)), "down"],
    ["Data points", String(candles.length)],
  ];

  const ul = document.getElementById("stats");
  ul.innerHTML = rows
    .map(([k, v, cls]) => `<li><span>${k}</span><span class="${cls || ""}">${v}</span></li>`)
    .join("");
}

/* ------------------------------------------------------------------ */
/* Quotes (sidebar + header) — polled on an interval                   */
/* ------------------------------------------------------------------ */
function buildSidebar() {
  for (const [group, items] of Object.entries(ASSETS)) {
    const box = document.querySelector(`.wl-group[data-group="${group.replace(/&/g, "&amp;")}"]`)
      || [...document.querySelectorAll(".wl-group")].find((e) => e.dataset.group === group);
    if (!box) continue;
    box.innerHTML =
      `<h3>${group}</h3>` +
      items
        .map(
          (a) => `
      <div class="wl-item" data-symbol="${a.symbol}" data-name="${a.name}">
        <div>
          <div class="wl-sym">${a.symbol}</div>
          <div class="wl-name">${a.name}</div>
        </div>
        <div class="wl-right">
          <div class="wl-price" data-q="price">—</div>
          <div class="wl-chg" data-q="chg">—</div>
        </div>
      </div>`
        )
        .join("");
  }

  document.querySelectorAll(".wl-item").forEach((el) => {
    el.addEventListener("click", () => selectSymbol(el.dataset.symbol, el.dataset.name));
  });
  highlightActive();
}

async function refreshQuotes() {
  const symbols = Object.values(ASSETS).flat().map((a) => a.symbol);
  if (!symbols.includes(state.symbol)) symbols.push(state.symbol);
  try {
    const res = await fetch(`/api/quote?symbols=${encodeURIComponent(symbols.join(","))}`);
    const { quotes } = await res.json();
    const map = {};
    (quotes || []).forEach((q) => (map[q.symbol] = q));

    document.querySelectorAll(".wl-item").forEach((el) => {
      const q = map[el.dataset.symbol];
      if (!q || q.error) return;
      const cls = q.change >= 0 ? "up" : "down";
      el.querySelector('[data-q="price"]').textContent = fmtPrice(q.price, q.currency);
      const chg = el.querySelector('[data-q="chg"]');
      chg.textContent = fmtPct(q.changePercent);
      chg.className = "wl-chg " + cls;
    });

    const cur = map[state.symbol];
    if (cur && !cur.error) updateHeader(cur);
  } catch (e) {
    console.warn("quote refresh failed", e);
  }
}

function updateHeader(q) {
  state.currency = q.currency || state.currency;
  document.getElementById("sym-name").textContent = state.name;
  document.getElementById("sym-ticker").textContent = q.symbol;
  document.getElementById("sym-price").textContent = fmtPrice(q.price, q.currency);
  const chgEl = document.getElementById("sym-change");
  const cls = q.change >= 0 ? "up" : "down";
  chgEl.textContent = `${q.change >= 0 ? "+" : ""}${fmtPrice(q.change, q.currency)} (${fmtPct(q.changePercent)})`;
  chgEl.className = "change " + cls;
}

/* ------------------------------------------------------------------ */
/* Selection + controls                                                */
/* ------------------------------------------------------------------ */
function selectSymbol(symbol, name) {
  state.symbol = symbol;
  state.name = name || symbol;
  document.getElementById("sym-name").textContent = state.name;
  document.getElementById("sym-ticker").textContent = symbol;
  highlightActive();
  loadHistory();
  refreshQuotes();
}

function highlightActive() {
  document.querySelectorAll(".wl-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.symbol === state.symbol);
  });
}

function wireControls() {
  document.querySelectorAll("#ranges button").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#ranges button").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.range = btn.dataset.range;
      loadHistory();
    });
  });

  document.getElementById("toggle-sma").addEventListener("change", (e) => {
    state.showSMA = e.target.checked;
    loadHistory();
  });

  // Search with debounce.
  const input = document.getElementById("search");
  const box = document.getElementById("search-results");
  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) { box.classList.remove("open"); return; }
    timer = setTimeout(() => doSearch(q, box, input), 250);
  });
  document.addEventListener("click", (e) => {
    if (!box.contains(e.target) && e.target !== input) box.classList.remove("open");
  });
}

async function doSearch(q, box, input) {
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
    const { results } = await res.json();
    if (!results || !results.length) { box.classList.remove("open"); return; }
    box.innerHTML = results
      .map(
        (r) => `<div class="item" data-symbol="${r.symbol}" data-name="${(r.name || "").replace(/"/g, "")}">
          <span class="sym">${r.symbol}</span>
          <span class="nm">${r.name || ""} · ${r.type || ""}</span>
        </div>`
      )
      .join("");
    box.classList.add("open");
    box.querySelectorAll(".item").forEach((el) => {
      el.addEventListener("click", () => {
        selectSymbol(el.dataset.symbol, el.dataset.name);
        box.classList.remove("open");
        input.value = "";
      });
    });
  } catch (e) {
    console.warn("search failed", e);
  }
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
function init() {
  setupPriceChart();
  buildSidebar();
  wireControls();
  loadHistory();
  refreshQuotes();
  setInterval(refreshQuotes, REFRESH_MS);
}

document.addEventListener("DOMContentLoaded", init);
