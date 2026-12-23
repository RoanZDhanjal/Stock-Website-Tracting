/* Compare up to four stocks side by side: performance chart (indexed to 0% at the start),
   overlaid factor radar, a metrics table that marks the best value in each row, and a
   return-correlation check that shows how much owning them together really diversifies. */
(function () {
  const MAX = 4;
  const COLORS = ["--series-1", "--series-2", "--series-3", "--series-4"];
  const PRESETS = [
    ["AI chip leaders", ["NVDA", "AMD", "AVGO", "MU"]],
    ["Big tech", ["MSFT", "GOOGL", "AMZN", "META"]],
    ["Oil producers", ["XOM", "CVX", "COP", "EOG"]],
    ["Nuclear & power", ["CEG", "VST", "OKLO", "CCJ"]],
    ["Big pharma", ["LLY", "ABBV", "AZN", "REGN"]],
    ["AI cloud", ["NBIS", "CRWV", "IREN"]],
  ];
  const RANGES = { "3M": 63, "6M": 126, "1Y": 252, "3Y": 756, "5Y": 1260 };
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

  function closeOn(h, date) {
    let lo = 0, hi = h.dates.length - 1, ans = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (h.dates[mid] <= date) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return ans < 0 ? null : h.close[ans];
  }

  /** Pearson correlation of daily returns over the last `days` common trading days. */
  function correlation(a, b, days = 252) {
    const mb = new Map(b.dates.map((d, i) => [d, b.close[i]]));
    const common = a.dates.map((d, i) => [d, a.close[i], mb.get(d)]).filter((x) => x[2] != null).slice(-(days + 1));
    if (common.length < 40) return null;
    const ra = [], rb = [];
    for (let i = 1; i < common.length; i++) { ra.push(common[i][1] / common[i - 1][1] - 1); rb.push(common[i][2] / common[i - 1][2] - 1); }
    const mean = (x) => x.reduce((s, v) => s + v, 0) / x.length;
    const ma = mean(ra), mb2 = mean(rb);
    let cov = 0, va = 0, vb = 0;
    for (let i = 0; i < ra.length; i++) { cov += (ra[i] - ma) * (rb[i] - mb2); va += (ra[i] - ma) ** 2; vb += (rb[i] - mb2) ** 2; }
    return va && vb ? cov / Math.sqrt(va * vb) : null;
  }

  // [label, getter, formatter, which is better: "high" | "low" | null]
  const pctF = (d = 0) => (v) => F.pct(v, d);
  const GROUPS = [
    ["Overview", [
      ["Price", (d) => d.quote.price, (v) => F.money(v), null],
      ["Market cap", (d) => d.fundamentals.market_cap, (v) => F.compact(v), null],
      ["Category", (d) => d.sheet.category, (v) => F.esc(v), null],
      ["Quant score (1-5)", (d) => d.grades.quant, (v) => F.num(v, 2), "high"],
      ["Rank on the list", (d) => d.grades.rank, (v, d) => `${v} of ${d.grades.out_of}`, "low"],
    ]],
    ["Factor grades", ["value", "growth", "profitability", "momentum", "revisions", "safety"].map((k) =>
      [k[0].toUpperCase() + k.slice(1), (d) => d.grades.factors[k]?.score, (v, d) => F.grade(d.grades.factors[k]?.grade), "high"])],
    ["Estimates & short interest", [
      ["EPS estimate change, 30 days", (d) => d.fundamentals.eps_rev_30d, (v) => F.delta(v, 1), "high"],
      ["EPS estimate change, 90 days", (d) => d.fundamentals.eps_rev_90d, (v) => F.delta(v, 1), "high"],
      ["Analysts raising vs cutting (30d)", (d) => d.fundamentals.eps_rev_breadth, (v, d) => `${d.fundamentals.eps_up_30d} up · ${d.fundamentals.eps_down_30d} down`, "high"],
      ["Share of float sold short", (d) => d.fundamentals.short_pct_float, (v) => F.pct(v, 1, false), "low"],
      ["Days to cover", (d) => d.fundamentals.short_ratio, (v) => F.num(v, 1), "low"],
    ]],
    ["Risk", [
      ["Risk score (1-10)", (d) => d.risk.score, (v, d) => F.risk(d.risk.level, v), "low"],
      ["Volatility", (d) => d.risk.values.volatility, (v) => F.pct(v, 0, false) + "/yr", "low"],
      ["Worst drop (5y)", (d) => d.risk.values.max_drawdown, pctF(0), "high"],
      ["Beta vs S&P 500", (d) => d.risk.values.beta, (v) => F.num(v, 2), "low"],
      ["Sharpe ratio (5y)", (d) => d.risk.values.sharpe, (v) => F.num(v, 2), "high"],
    ]],
    ["Timing", [
      ["Signal", (d) => d.signals?.action, (v) => F.signal(v, true), null],
      ["Trend", (d) => d.signals?.trend, (v) => F.trend(v), null],
      ["RSI (14-day)", (d) => d.signals?.rsi, (v) => F.num(v, 0), null],
      ["From 52-week high", (d) => (d.signals ? -d.signals.pct_below_high : null), pctF(0), "high"],
      ["Stop-loss distance", (d) => d.signals?.stop_pct, (v) => "-" + F.pct(v, 0, false), null],
    ]],
    ["Returns", [
      ["1 month", (d) => d.quote.change_1m, (v) => F.delta(v, 0), "high"],
      ["Year to date", (d) => d.quote.change_ytd, (v) => F.delta(v, 0), "high"],
      ["1 year", (d) => d.quote.change_1y, (v) => F.delta(v, 0), "high"],
      ["5 years", (d) => d.quote.change_5y, (v) => F.delta(v, 0), "high"],
      ["Buy & hold, per year (backtest)", (d) => d.backtest?.[0]?.annual_return, (v) => F.delta(v, 1), "high"],
    ]],
    ["Valuation", [
      ["P/E (trailing)", (d) => pos(d.fundamentals.trailing_pe), (v) => F.ratio(v), "low"],
      ["P/E (forward)", (d) => pos(d.fundamentals.forward_pe), (v) => F.ratio(v), "low"],
      ["PEG", (d) => pos(d.fundamentals.peg), (v) => F.num(v, 2), "low"],
      ["Price / sales", (d) => pos(d.fundamentals.price_to_sales), (v) => F.ratio(v), "low"],
      ["Analyst target upside", (d) => d.fundamentals.analyst_upside, (v) => F.delta(v, 0), "high"],
    ]],
    ["Growth", [
      ["Revenue growth (latest qtr)", (d) => d.fundamentals.revenue_growth, (v) => F.delta(v, 0), "high"],
      ["Earnings growth (latest qtr)", (d) => d.fundamentals.earnings_growth, (v) => F.delta(v, 0), "high"],
      ["Projected growth (research list)", (d) => d.sheet.projected_growth, (v, d) => `${F.pct(v, 0)} <span class="muted small">${F.esc(d.sheet.metric)}</span>`, "high"],
    ]],
    ["Profitability & health", [
      ["Gross margin", (d) => d.fundamentals.gross_margin, (v) => F.pct(v, 0, false), "high"],
      ["Operating margin", (d) => d.fundamentals.operating_margin, pctF(0), "high"],
      ["Profit margin", (d) => d.fundamentals.profit_margin, pctF(0), "high"],
      ["Return on equity", (d) => d.fundamentals.roe, pctF(0), "high"],
      ["Free-cash-flow margin", (d) => d.fundamentals.fcf_margin, pctF(0), "high"],
      ["Debt / equity", (d) => d.fundamentals.debt_to_equity, (v) => F.num(v, 2), "low"],
      ["Dividend yield", (d) => d.fundamentals.dividend_yield, (v) => F.pct(v, 2, false), null],
    ]],
    ["Who's buying", [
      ["Famous funds holding it", (d) => d.famous_funds.length, (v) => `${v} of 13`, "high"],
      ["Insider buys (6 months)", (d) => d.insiders.buys, (v, d) => `${v}${d.insiders.buy_value ? ` <span class="muted small">${F.compact(d.insiders.buy_value)}</span>` : ""}`, "high"],
      ["Insider sales (6 months)", (d) => d.insiders.sells, (v, d) => `${v}${d.insiders.sell_value ? ` <span class="muted small">${F.compact(d.insiders.sell_value)}</span>` : ""}`, null],
      ["Analyst consensus", (d) => d.fundamentals.analyst_rating, (v) => F.esc((v || "").replace("_", " ")), null],
    ]],
    ["The thesis", [
      ["Growth driver", (d) => d.sheet.driver, (v) => F.esc(v), null],
      ["Main risk", (d) => d.sheet.main_risk, (v) => F.esc(v), null],
      ["Next earnings", (d) => d.next_earnings, (v) => F.date(v), null],
    ]],
  ];
  function pos(v) { return F.ok(v) && v > 0 ? v : null; }

  window.comparePage = async function (app, params) {
    const sum = await SS.summary();
    const known = new Set(sum.stocks.map((r) => r.ticker));
    let tickers = (params.get("t") || "").toUpperCase().split(",").map((x) => x.trim()).filter((t) => known.has(t));
    tickers = [...new Set(tickers)].slice(0, MAX);
    const go = (list) => { location.hash = list.length ? `#/compare?t=${list.join(",")}` : "#/compare"; };

    const picker = `
      <div class="chips" id="cmp-chips">
        ${tickers.map((t, i) => `<span class="chip"><span class="sw" style="background:var(${COLORS[i]})"></span>${F.esc(t)}
          <button data-rm="${t}" aria-label="Remove ${t}">×</button></span>`).join("")}
        ${tickers.length < MAX ? `<form class="chip-add" id="cmp-add"><input id="cmp-input" list="cmp-list" placeholder="${tickers.length ? "Add another stock" : "Add a stock, e.g. NVDA"}" aria-label="Add a stock to compare">
          <datalist id="cmp-list">${sum.stocks.filter((r) => !tickers.includes(r.ticker)).map((r) => `<option value="${r.ticker}">${F.esc(r.company)}</option>`).join("")}</datalist></form>` : ""}
      </div>`;
    const presets = `<p class="small muted" style="margin:12px 0 0">Quick picks:
      ${PRESETS.map(([n, l]) => `<a class="pill" href="#/compare?t=${l.join(",")}">${n}</a>`).join(" ")}</p>`;

    if (tickers.length < 2) {
      app.innerHTML = `<h1>Compare stocks</h1>
        <p class="muted">Pick two to four stocks to see them side by side. You can also tick stocks in the <a href="#/screener">screener</a> and press Compare.</p>
        <div class="card">${picker}${presets}</div>`;
      bindPicker(tickers, go, known, sum);
      return;
    }

    app.innerHTML = `<h1>Compare stocks</h1><div class="card">${picker}${presets}</div><p class="loading">Loading…</p>`;
    bindPicker(tickers, go, known, sum);
    const data = await Promise.all(tickers.map((t) => SS.stockData(t)));
    const bench = await SS.load("data/benchmarks.json");
    const colors = tickers.map((_, i) => css(COLORS[i]));

    // quick verdicts
    const best = (get, dir) => {
      const vals = data.map((d) => [d.ticker, get(d)]).filter(([, v]) => F.ok(v));
      if (!vals.length) return null;
      return vals.reduce((a, b) => ((dir === "high" ? b[1] > a[1] : b[1] < a[1]) ? b : a))[0];
    };
    const verdicts = [
      ["Highest quant score", best((d) => d.grades.quant, "high")],
      ["Lowest risk", best((d) => d.risk.score, "low")],
      ["Cheapest (forward P/E)", best((d) => pos(d.fundamentals.forward_pe), "low")],
      ["Fastest revenue growth", best((d) => d.fundamentals.revenue_growth, "high")],
      ["Best 1-year return", best((d) => d.quote.change_1y, "high")],
      ["Most analyst upside", best((d) => d.fundamentals.analyst_upside, "high")],
    ].filter(([, t]) => t);

    // correlation
    const pairs = [];
    for (let i = 0; i < data.length; i++) for (let j = i + 1; j < data.length; j++) {
      pairs.push([data[i].ticker, data[j].ticker, correlation(data[i].history, data[j].history)]);
    }
    const spyCorr = data.map((d) => correlation(d.history, bench.SPY));
    const valid = pairs.filter((p) => F.ok(p[2]));
    const avgCorr = valid.length ? valid.reduce((a, p) => a + p[2], 0) / valid.length : null;
    const tight = valid.filter((p) => p[2] >= 0.7).sort((a, b) => b[2] - a[2]);
    const corrNote = !F.ok(avgCorr) ? "" : avgCorr >= 0.6
      ? `These stocks move together a lot (average correlation ${avgCorr.toFixed(2)}). Owning all of them is closer to one big bet than to ${data.length} separate ones.`
      : avgCorr >= 0.35
        ? `Moderate overlap (average correlation ${avgCorr.toFixed(2)}). They share some market moves but still spread the risk.`
        : `Low overlap (average correlation ${avgCorr.toFixed(2)}). These tend to move independently, which is good for diversification.`;
    const corrColor = (v) => {
      if (!F.ok(v)) return "";
      const c = Charts.divergingColor(v, 1);
      return `background:${c.bg};color:${c.dark ? "#fff" : "#191919"}`;
    };

    // table
    const table = GROUPS.map(([g, rows]) => `<tr class="group"><td colspan="${data.length + 1}">${g}</td></tr>` + rows.map(([label, get, fmt, better]) => {
      const vals = data.map(get);
      const nums = vals.filter((v) => typeof v === "number" && F.ok(v));
      let bestV = null;
      if (better && nums.length >= 2 && new Set(nums).size > 1) bestV = better === "high" ? Math.max(...nums) : Math.min(...nums);
      return `<tr><td class="metric">${label}</td>${vals.map((v, i) => {
        const empty = v === null || v === undefined || v === "" || (typeof v === "number" && !F.ok(v));
        return `<td class="${bestV !== null && v === bestV ? "best" : ""}">${empty ? '<span class="muted">—</span>' : fmt(v, data[i])}</td>`;
      }).join("")}</tr>`;
    }).join("")).join("");

    app.innerHTML = `
      <h1>Compare stocks</h1>
      <div class="card">${picker}${presets}</div>

      <div class="grid cols-3" style="margin-top:16px">
        <div class="card span-2">
          <div class="chart-controls"><h2 style="margin:0">Performance</h2>
            <div class="seg" id="cmp-range">${Object.keys(RANGES).map((r) => `<button data-r="${r}" class="${r === "1Y" ? "on" : ""}">${r}</button>`).join("")}</div></div>
          <div class="legend">${data.map((d, i) => `<span><span class="key" style="background:${colors[i]}"></span>${F.esc(d.ticker)}</span>`).join("")}
            <label class="small" style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="cmp-spy" checked> <span class="key" style="background:var(--text-2)"></span>S&amp;P 500 (SPY)</label></div>
          <div id="cmp-chart"></div>
          <p class="muted small" id="cmp-chart-note">Change since the start of the period. Prices adjusted for dividends.</p>
        </div>
        <div class="card">
          <h2>Factor grades</h2>
          <div style="display:flex;justify-content:center">${Charts.radarMulti(data.map((d, i) => ({ name: d.ticker, factors: d.grades.factors, color: colors[i] })), 290)}</div>
          <div class="legend" style="justify-content:center">${data.map((d, i) => `<span><span class="key" style="background:${colors[i]}"></span>${F.esc(d.ticker)} ${F.num(d.grades.quant, 2)}</span>`).join("")}</div>
          <h3 style="margin-top:10px">At a glance</h3>
          <ul class="mini-list">${verdicts.map(([l, t]) => `<li><span class="small">${l}</span>${SS.link(t)}</li>`).join("")}</ul>
        </div>
      </div>

      <div class="grid cols-3" style="margin-top:16px">
        <div class="card span-2">
          <h2>Side by side</h2>
          <p class="card-sub">★ marks the best value in each row (where "best" is clear-cut). ${Live.stamp(sum)}. ${Live.basis(sum)}</p>
          <div class="table-wrap"><table class="cmp">
            <thead><tr><th><span class="sr-only">Measure</span></th>${data.map((d, i) => `<th><span class="key" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${colors[i]}"></span>
              ${SS.link(d.ticker)}<div class="small muted" style="text-transform:none;letter-spacing:0;font-weight:400">${F.esc(d.profile.name)}</div></th>`).join("")}</tr></thead>
            <tbody>${table}</tbody></table></div>
        </div>
        <div class="card">
          <h2>Do they move together?</h2>
          <p class="card-sub">Correlation of daily returns over the past year: 1 = always move together, 0 = unrelated.</p>
          <div class="table-wrap"><table class="corr"><thead><tr><th><span class="sr-only">Stock</span></th>${data.map((d) => `<th>${F.esc(d.ticker)}</th>`).join("")}</tr></thead><tbody>
            ${data.map((a, i) => `<tr><th>${F.esc(a.ticker)}</th>${data.map((b, j) => {
              if (i === j) return '<td class="cell muted">—</td>';
              const p = pairs.find((x) => (x[0] === a.ticker && x[1] === b.ticker) || (x[1] === a.ticker && x[0] === b.ticker));
              return `<td class="cell" style="${corrColor(p[2])}">${F.ok(p[2]) ? p[2].toFixed(2) : "—"}</td>`;
            }).join("")}</tr>`).join("")}
            <tr><th>SPY</th>${spyCorr.map((v) => `<td class="cell" style="${corrColor(v)}">${F.ok(v) ? v.toFixed(2) : "—"}</td>`).join("")}</tr>
          </tbody></table></div>
          <p class="small" style="margin-top:10px">${corrNote}</p>
          ${tight.length ? `<p class="small muted">Most alike: ${tight.slice(0, 3).map((p) => `${p[0]} &amp; ${p[1]} (${p[2].toFixed(2)})`).join(", ")}.</p>` : ""}
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
            ${data.map((d) => `<a class="btn small" href="#/portfolio?buy=${d.ticker}">+ Paper trade ${F.esc(d.ticker)}</a>`).join("")}
          </div>
        </div>
      </div>`;
    bindPicker(tickers, go, known, sum);

    const draw = (range) => {
      const days = RANGES[range];
      const spy = bench.SPY;
      const dates = spy.dates.slice(-days);
      const index = (h) => {
        let base = null;
        return dates.map((d) => {
          if (d < h.dates[0]) return null;
          const v = closeOn(h, d);
          if (v == null) return null;
          if (base === null) base = v;
          return v / base - 1;
        });
      };
      const series = data.map((d, i) => ({ name: d.ticker, values: index(d.history), color: colors[i] }));
      if (document.getElementById("cmp-spy").checked) series.push({ name: "SPY", values: index(spy), color: css("--text-2"), width: 1.5 });
      Charts.lineChart(document.getElementById("cmp-chart"), dates, series, {
        height: 460, label: `Performance compared, ${range}`, yFormat: (v) => F.pct(v, 0), tipFormat: (v) => F.pct(v, 1),
        refs: [{ value: 0, label: "Start" }] });
      const late = data.filter((d) => d.history.dates[0] > dates[0]).map((d) => `${d.ticker} (from ${d.history.dates[0]})`);
      document.getElementById("cmp-chart-note").textContent = "Change since the start of the period. Prices adjusted for dividends." +
        (late.length ? ` Shorter history: ${late.join(", ")}, measured from its first day.` : "");
    };
    draw("1Y");
    document.getElementById("cmp-range").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      document.querySelectorAll("#cmp-range button").forEach((x) => x.classList.toggle("on", x === b));
      draw(b.dataset.r);
    });
    document.getElementById("cmp-spy").addEventListener("change", () => document.querySelector("#cmp-range button.on").click());
  };

  function bindPicker(tickers, go, known, sum) {
    document.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", () => go(tickers.filter((t) => t !== b.dataset.rm))));
    const form = document.getElementById("cmp-add");
    if (!form) return;
    const input = document.getElementById("cmp-input");
    const add = () => {
      const q = input.value.trim().toUpperCase();
      if (!q) return;
      const hit = known.has(q) ? q : sum.stocks.find((r) => r.company.toUpperCase().includes(q))?.ticker;
      if (hit && !tickers.includes(hit)) go([...tickers, hit]);
      else { input.value = ""; input.placeholder = hit ? `${hit} is already here` : `"${q}" isn't on the list`; }
    };
    form.addEventListener("submit", (e) => { e.preventDefault(); add(); });
    input.addEventListener("change", () => { if (known.has(input.value.trim().toUpperCase())) add(); });
  }
})();
