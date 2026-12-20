/* Stock page price chart, drawn with TradingView Lightweight Charts (site/vendor/lightweight-charts, Apache 2.0).
   Daily candles for up to a year, weekly candles for 3 and 5 years, a line view for beginners, 50- and 200-day
   averages, volume in its own strip, the stop-loss idea as a dashed line and insider buys as markers. Drag or
   pinch to scroll and zoom. Falls back to the simple SVG chart if the library didn't load. */
(function () {
  const RANGES = { "3M": [63, "day"], "6M": [126, "day"], "1Y": [252, "day"], "3Y": [156, "week"], "5Y": [Infinity, "week"] };
  const TYPE_KEY = "stockscope.chart.type";

  /** Monday of the week a "YYYY-MM-DD" date falls in, as "YYYY-MM-DD". */
  function weekOf(d) {
    const t = new Date(d + "T00:00:00Z"), dow = (t.getUTCDay() + 6) % 7;
    return new Date(t - dow * 864e5).toISOString().slice(0, 10);
  }

  /** Daily candles -> weekly candles. Each week is dated by its first trading day; extra[] series keep their last value. */
  function toWeekly(h, extra = []) {
    const out = { dates: [], open: [], high: [], low: [], close: [], volume: [], extra: extra.map(() => []) };
    let wk = null;
    h.dates.forEach((d, i) => {
      const w = weekOf(d), n = out.dates.length - 1;
      if (w !== wk) {
        wk = w;
        out.dates.push(d); out.open.push(h.open[i]); out.high.push(h.high[i]); out.low.push(h.low[i]);
        out.close.push(h.close[i]); out.volume.push(h.volume[i] || 0); extra.forEach((s, j) => out.extra[j].push(s[i]));
      } else {
        out.high[n] = Math.max(out.high[n], h.high[i]); out.low[n] = Math.min(out.low[n], h.low[i]);
        out.close[n] = h.close[i]; out.volume[n] += h.volume[i] || 0; extra.forEach((s, j) => { out.extra[j][n] = s[i]; });
      }
    });
    return out;
  }

  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const alpha = (hex, a) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  };
  const vol = (v) => (v >= 1e9 ? (v / 1e9).toFixed(2) + "B" : v >= 1e6 ? (v / 1e6).toFixed(1) + "M" : v >= 1e3 ? (v / 1e3).toFixed(0) + "K" : String(v));

  let current = null, active = null;   // the chart on screen (removed before drawing another) and its controls
  const dispose = () => { if (current) { current.remove(); current = null; active = null; } };
  if (typeof window !== "undefined") addEventListener("hashchange", dispose);

  /**
   * el: the container. d: the stock's data file. sig: its timing signal (for the stop line).
   * Returns { setRange(range) } so the page's range buttons can drive it.
   */
  function render(el, d, sig) {
    dispose();
    const LWC = window.LightweightCharts, h = d.history;
    const hasCandles = Array.isArray(h.open) && h.open.length === h.close.length;
    if (!LWC) return null;

    let type = hasCandles ? (localStorage.getItem(TYPE_KEY) || "candles") : "line";
    let range = "1Y";
    const s50 = Charts.sma(h.close, 50, d.sma_seed.slice(-49)), s200 = Charts.sma(h.close, 200, d.sma_seed);
    const daily = { dates: h.dates, open: h.open, high: h.high, low: h.low, close: h.close, volume: h.volume || [], s50, s200 };
    let weekly = null;
    const frame = (unit) => {
      if (unit === "day" || !hasCandles) return daily;
      if (!weekly) { const w = toWeekly(h, [s50, s200]); weekly = { ...w, s50: w.extra[0], s200: w.extra[1] }; }
      return weekly;
    };

    el.innerHTML = `
      <div class="pc-top">
        <div class="pc-legend" id="pc-legend" aria-hidden="true"></div>
        ${hasCandles ? `<div class="seg" id="pc-type" role="group" aria-label="Chart style">
          <button type="button" data-t="candles" aria-pressed="${type === "candles"}" class="${type === "candles" ? "on" : ""}">Candles</button>
          <button type="button" data-t="line" aria-pressed="${type === "line"}" class="${type === "line" ? "on" : ""}">Line</button></div>` : ""}
      </div>
      <p class="sr-only" id="pc-summary" aria-live="polite"></p>
      <div class="pc-canvas" id="pc-canvas"></div>
      <p class="pc-foot muted small"><span id="pc-unit"></span> Drag to scroll, pinch or scroll-wheel to zoom.
        ${hasCandles ? `<button type="button" class="tip" data-term="candles" aria-expanded="false" aria-label="How to read candles">?</button>` : ""}</p>`;
    const canvas = el.querySelector("#pc-canvas"), legend = el.querySelector("#pc-legend");

    const up = css("--good"), down = css("--critical"), text2 = css("--text-2"), grid = css("--grid"), border = css("--border");
    const chart = LWC.createChart(canvas, {
      autoSize: true,
      layout: { background: { type: "solid", color: css("--surface") }, textColor: text2, fontSize: 11,
        fontFamily: getComputedStyle(document.body).fontFamily, attributionLogo: true, panes: { separatorColor: border, enableResize: false } },
      grid: { vertLines: { visible: false }, horzLines: { color: grid } },
      rightPriceScale: { borderColor: border },
      timeScale: { borderColor: border, rightOffset: 4, minBarSpacing: 2 },
      crosshair: { mode: LWC.CrosshairMode.Magnet },
      handleScroll: { vertTouchDrag: false },          // vertical swipes scroll the page, not the chart
    });
    const usd = { type: "custom", minMove: 0.01, formatter: (p) => "$" + p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) };
    current = chart;

    const price = type === "candles"
      ? chart.addSeries(LWC.CandlestickSeries, { upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false, priceFormat: usd })
      : chart.addSeries(LWC.AreaSeries, { lineColor: css("--series-1"), lineWidth: 2, topColor: alpha(css("--series-1"), 0.22), bottomColor: alpha(css("--series-1"), 0.02), priceFormat: usd });
    const avg = (color) => chart.addSeries(LWC.LineSeries, { color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: usd });
    const a50 = avg(css("--series-2")), a200 = avg(css("--series-3"));
    const volume = daily.volume.length ? chart.addSeries(LWC.HistogramSeries, { priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false }, 1) : null;
    if (volume) { chart.panes()[0].setStretchFactor(0.8); chart.panes()[1].setStretchFactor(0.2); }
    if (sig && F.ok(sig.stop_loss)) price.createPriceLine({ price: sig.stop_loss, color: down, lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, axisLabelVisible: true, title: "Stop idea" });
    const markers = LWC.createSeriesMarkers ? LWC.createSeriesMarkers(price, []) : null;

    let fr = null;
    const legendFor = (i) => {
      if (i < 0 || !fr) return;
      const prev = i > 0 ? fr.close[i - 1] : null, c = fr.close[i];
      const chg = prev ? c / prev - 1 : null;
      const ohlc = type === "candles"
        ? ["O", "H", "L", "C"].map((k, j) => `<span><i>${k}</i> ${F.money([fr.open, fr.high, fr.low, fr.close][j][i])}</span>`).join("")
        : `<span><b>${F.money(c)}</b></span>`;
      legend.innerHTML = `<span class="pc-date">${fr === weekly ? "Week of " : ""}${F.date(fr.dates[i])}</span>${ohlc}
        ${chg !== null ? `<span>${F.delta(chg, 2)}</span>` : ""}
        ${fr.volume.length ? `<span><i>Vol</i> ${vol(fr.volume[i])}</span>` : ""}
        <span><i class="k" style="background:var(--series-2)"></i>50-day ${F.money(fr.s50[i])}</span>
        <span><i class="k" style="background:var(--series-3)"></i>200-day ${F.money(fr.s200[i])}</span>`;
    };

    function load(unit) {
      fr = frame(unit);
      const t = fr.dates;
      price.setData(type === "candles"
        ? t.map((time, i) => ({ time, open: fr.open[i], high: fr.high[i], low: fr.low[i], close: fr.close[i] }))
        : t.map((time, i) => ({ time, value: fr.close[i] })));
      const line = (vals) => t.map((time, i) => (F.ok(vals[i]) ? { time, value: vals[i] } : { time }));
      a50.setData(line(fr.s50)); a200.setData(line(fr.s200));
      if (volume) volume.setData(t.map((time, i) => ({ time, value: fr.volume[i], color: alpha(fr.close[i] >= fr.open[i] ? up : down, 0.45) })));
      if (markers) {
        const index = new Set(t), snap = (d) => (unit === "week" ? t.find((x) => weekOf(x) === weekOf(d)) : d);
        markers.setMarkers((d.insiders?.recent || []).filter((x) => x.kind === "Buy").map((x) => snap(x.date)).filter((x) => index.has(x))
          .sort().map((time) => ({ time, position: "belowBar", shape: "arrowUp", color: up, text: "Insider buy" })));
      }
      el.querySelector("#pc-unit").textContent = type === "line" ? (unit === "week" ? "Weekly closes." : "Daily closes.")
        : unit === "week" ? "Each candle is one week." : "Each candle is one trading day.";
    }

    function setRange(r) {
      range = r;
      const [bars, unit] = RANGES[r];
      if (!fr || (fr === weekly) !== (unit === "week" && hasCandles)) load(unit);
      const n = fr.dates.length, from = Math.max(0, n - Math.min(bars, n));
      chart.timeScale().setVisibleLogicalRange({ from: from - 0.5, to: n - 1 + 4 });
      legendFor(n - 1);
      const a = fr.close[from], b = fr.close[n - 1];
      const span = (xs) => (xs || fr.close).slice(from).filter(F.ok);
      const hi = Math.max(...span(fr.high)), lo = Math.min(...span(fr.low));
      const last = h.dates[h.dates.length - 1];   // a weekly candle is dated by its first day; the price is the latest close
      const text = `${d.ticker} over ${r}: from ${F.money(a)} on ${F.date(fr.dates[from])} to ${F.money(b)} on ${F.date(last)}, ${F.pct(b / a - 1)}. High ${F.money(hi)}, low ${F.money(lo)}.`;
      el.querySelector("#pc-summary").textContent = "Price chart. " + text;   // the canvas itself can't be read aloud
    }

    chart.subscribeCrosshairMove((p) => {
      if (!fr) return;
      if (!p || p.time === undefined) return legendFor(fr.dates.length - 1);
      legendFor(fr.dates.indexOf(p.time));
    });
    el.querySelector("#pc-type")?.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-t]");
      if (!b || b.dataset.t === type) return;
      localStorage.setItem(TYPE_KEY, b.dataset.t);
      render(el, d, sig);
      setActiveRange(range);
    });

    setRange(range);
    active = { setRange };
    return active;
  }
  /** Switch the range of whichever chart is on screen (the page's 3M ... 5Y buttons call this). */
  function setActiveRange(r) { if (active) active.setRange(r); }

  const API = { render, setRange: setActiveRange, toWeekly, weekOf };
  if (typeof window !== "undefined") window.PriceChart = API;
  if (typeof module !== "undefined") module.exports = API;
})();
