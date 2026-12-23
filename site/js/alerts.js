/* Signal alerts: what changed across the list, rebuilt each day from price history by
   pipeline/alerts.py, plus personal alerts for your watchlist and paper portfolio (computed here,
   in the browser, from data saved on this device). */
(function () {
  const TYPES = {
    signal: "Signal changes", cross: "Trend crosses", rsi: "RSI extremes",
    move: "Big moves", high: "52-week highs", insider: "Insider buys", estimate: "Estimate cuts", estimate_up: "Estimate raises",
  };
  const ICON = { good: "↑", warning: "!", serious: "↘", critical: "↓" };
  const WL_KEY = "stockscope.watchlist";
  const watchlist = () => { try { return new Set(JSON.parse(localStorage.getItem(WL_KEY) || "[]")); } catch { return new Set(); } };

  const statusIcon = (sev, label) =>
    `<span class="status s-${sev}" title="${F.esc(label || sev)}"><span class="icon" aria-hidden="true">${ICON[sev] || "•"}</span></span>`;

  function niceDate(d, withYear = false) {
    const dt = new Date(d + "T12:00:00");
    return dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) });
  }
  const daysBetween = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 864e5);

  /** Every position in every paper portfolio, with its stop / target and the portfolio's name. */
  function paperHoldings() {
    if (!window.Paper) return [];
    const out = [];
    for (const p of window.Paper.loadState().portfolios) {
      const st = window.Paper.replay(p);
      if (!st.error) for (const [t, h] of Object.entries(st.holdings)) out.push({ ...h, t, portfolio: p.name });
    }
    return out;
  }

  /** Alerts that depend on this browser's watchlist and paper portfolio. Newest / most urgent first. */
  function personal(s) {
    const wl = watchlist(), held = paperHoldings();
    const mine = new Set([...wl, ...held.map((h) => h.t)]);
    const researched = new Set(s.stocks.map((r) => r.ticker));
    const rows = Object.fromEntries([...s.stocks, ...(s.extra || []).map((e) => ({ ...e, company: e.name })),
      ...s.benchmarks.map((b) => ({ ...b, company: `${b.name} index fund` }))].map((r) => [r.ticker, r]));
    const out = [];
    const on = (k) => !window.Prefs || Prefs.alertOn(k);
    if (on("stops")) for (const h of held) {
      const t = h.t, r = rows[t];
      if (!r || r.ended) continue;
      const base = { ticker: t, company: r.company, noLink: !researched.has(t) };
      if (h.stop && r.price <= h.stop)
        out.push({ ...base, severity: "critical", title: "Below your stop-loss", detail: `${F.money(r.price)} vs stop ${F.money(h.stop)} in "${h.portfolio}". Time to apply your exit rule.` });
      else if (h.target && r.price >= h.target)
        out.push({ ...base, severity: "good", title: "Hit your price target", detail: `${F.money(r.price)} vs target ${F.money(h.target)} in "${h.portfolio}". Consider taking some profit.` });
    }
    for (const t of mine) {
      const r = rows[t];
      if (!r) continue;
      if (r.next_earnings && on("earnings")) {
        const n = daysBetween(s.as_of, r.next_earnings);
        if (n >= 0 && n <= 7) out.push({ ticker: t, company: r.company, severity: "warning", title: `Earnings ${n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`}`, detail: `Reports ${niceDate(r.next_earnings)}. Prices often jump either way on results.` });
      }
    }
    // latest signal change and estimate cut / raise per stock in the last 5 trading days (the feed is newest first)
    const lastDays = [...new Set((s.alerts || []).map((a) => a.date))].sort().slice(-5);
    const done = new Set();
    for (const a of s.alerts || []) {
      const key = a.ticker + " " + a.type;
      if (mine.has(a.ticker) && (a.type === "signal" || a.type === "estimate" || a.type === "estimate_up") && lastDays.includes(a.date) && !done.has(key) && on(a.type)) {
        done.add(key);
        out.push({ ...a, detail: `${niceDate(a.date)} · ${a.detail}` });
      }
    }
    const order = { critical: 0, serious: 1, warning: 2, good: 3 };
    return { items: out.sort((a, b) => order[a.severity] - order[b.severity] || (b.date || "").localeCompare(a.date || "")), mine, wl, held: Object.fromEntries(held.map((h) => [h.t, h])) };
  }

  /** "WAIT → BUY / HOLD" drawn with the site's signal badges, or the plain title for other events. */
  /** Beginner detail level: say what an RSI alert means instead of naming the indicator. */
  const beginner = () => window.Prefs?.level?.() === "beginner";
  function plain(text) {
    if (!beginner()) return text;
    const t = String(text || "")
      .replace(/\s*\(RSI (above|below) \d+\)/i, (m, dir) => (dir.toLowerCase() === "above" ? " (rose fast)" : " (fell fast)"))
      .replace(/^RSI \d+:\s*/i, "")
      .replace(/,\s*RSI \d+(?=[,.]|$)/i, "")
      .replace(/\s*\(RSI \d+\)/i, "")
      .replace(/RSI \d+ says (it )?/i, "it ");
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  function headline(a) {
    if (a.type === "signal" && a.old && a.new)
      return `${F.signal(a.old, true)} <span class="muted" aria-label="changed to">→</span> ${F.signal(a.new, true)}`;
    return `<b>${F.esc(plain(a.title))}</b>`;
  }

  function alertRow(a, opts = {}) {
    const head = opts.head !== false;
    return `<li class="alert-row">
      ${statusIcon(a.severity, a.title)}
      <div class="alert-main">
        ${head ? `<div class="alert-head">${a.noLink ? `<b>${F.esc(a.ticker)}</b>` : `${SS.starBtn(a.ticker)} ${SS.link(a.ticker)}`}${a.company ? ` <span class="co small">${F.esc(a.company)}</span>` : ""}</div>`
          : `<div class="muted small">${niceDate(a.date)}</div>`}
        <div class="alert-what">${headline(a)}</div>
        <div class="muted small">${F.esc(plain(a.detail))}</div>
      </div>
      ${a.type ? `<span class="pill">${F.esc(TYPES[a.type] || a.type)}</span>` : ""}
    </li>`;
  }

  async function alertsPage(app, params) {
    const s = await SS.summary();
    const feedAll = s.alerts || [];
    const days = [...new Set(feedAll.map((a) => a.date))].sort().reverse();
    const scope = params.get("scope") || "all";
    const span = +(params.get("days") || 5);
    const wanted = Object.keys(TYPES).filter((t) => Prefs.alertOn(t));
    const types = new Set((params.get("types") || (wanted.length ? wanted : Object.keys(TYPES)).join(",")).split(",").filter((t) => TYPES[t]));
    const mySectors = Prefs.sectors(), sectorOf = Object.fromEntries(s.stocks.map((r) => [r.ticker, Galaxy.groupOf(r.category)]));
    const me = personal(s);

    const inScope = (a) => scope === "all" || (scope === "watch" ? me.wl.has(a.ticker) : scope === "paper" ? a.ticker in me.held
      : scope === "sectors" ? mySectors.includes(sectorOf[a.ticker]) : true);
    const window_ = new Set(days.slice(0, span));
    const feed = feedAll.filter((a) => window_.has(a.date) && inScope(a) && types.has(a.type));

    const set = (k, v) => {
      const p = new URLSearchParams({ scope, days: span, types: [...types].join(",") });
      p.set(k, v);
      return `#/alerts?${p}`;
    };
    const sigs = feedAll.filter((a) => window_.has(a.date) && inScope(a) && a.type === "signal");
    const bull = sigs.filter((a) => a.new.startsWith("BUY")).length;
    const bear = sigs.filter((a) => a.new.startsWith("AVOID") || a.new.includes("BREAKING")).length;
    const moves = feedAll.filter((a) => window_.has(a.date) && inScope(a) && a.type === "move").length;
    const spanLabel = span === 1 ? `on ${niceDate(days[0] || s.as_of)}` : `in the last ${span} trading days`;

    const byDate = {};
    feed.forEach((a) => (byDate[a.date] = byDate[a.date] || []).push(a));
    const scopeEmpty = scope === "watch" && !me.wl.size ? "Your watchlist is empty. Star (☆) stocks anywhere on the site to follow them here."
      : scope === "paper" && !Object.keys(me.held).length ? 'No open positions in your paper portfolios. <a href="#/portfolio">Open the paper portfolio</a>.'
      : scope === "sectors" && !mySectors.length ? 'Pick the sectors you care about in <a href="#/settings">Settings</a> to filter alerts by them.' : "";

    app.innerHTML = `
      <section class="hero">
        <h1>Signal alerts</h1>
        <p>What changed across the ${s.stocks.length} stocks: timing-signal changes, trend crosses, RSI extremes, big daily
        moves, new highs, insider buying and analysts cutting or raising their earnings estimates. Rebuilt every trading day; latest close ${F.date(s.as_of)}.
        Alerts flag things to look at, not things to trade on.</p>
      </section>

      <div class="card">
        <h2>For you</h2>
        <p class="card-sub">From your watchlist (${me.wl.size} stock${me.wl.size === 1 ? "" : "s"}) and paper portfolios
          (${Object.keys(me.held).length} position${Object.keys(me.held).length === 1 ? "" : "s"}): stop-loss and target hits, earnings in the next week, and signal changes and estimate changes in the last 5 days.
          Saved in this browser only. <a href="#/settings">Choose which alerts you get</a>.</p>
        ${me.items.length ? `<ul class="alert-list">${me.items.map((a) => alertRow(a)).join("")}</ul>`
          : me.mine.size ? '<p class="muted">Nothing needs your attention right now.</p>'
          : '<p class="muted">Star (☆) stocks or open a <a href="#/portfolio">paper portfolio</a> and their alerts will show up here.</p>'}
      </div>

      <div class="filters alert-filters" style="margin-top:16px">
        <div class="seg" role="group" aria-label="Which stocks">${[["all", "All stocks"], ["watch", "My watchlist"], ["paper", "Paper holdings"], ["sectors", "My sectors"]]
          .map(([k, l]) => `<a class="seg-a ${scope === k ? "on" : ""}" href="${set("scope", k)}">${l}</a>`).join("")}</div>
        <div class="seg" role="group" aria-label="Period">${[[1, "Latest day"], [5, "5 days"], [20, "20 days"]]
          .map(([k, l]) => `<a class="seg-a ${span === k ? "on" : ""}" href="${set("days", k)}">${l}</a>`).join("")}</div>
        <div class="type-chips" role="group" aria-label="Alert types">${Object.entries(TYPES).map(([k, l]) => {
          const next = new Set(types); next.has(k) ? next.delete(k) : next.add(k);
          return `<a class="tchip ${types.has(k) ? "on" : ""}" href="${set("types", [...next].join(",") || k)}">${types.has(k) ? "✓ " : ""}${l}</a>`;
        }).join("")}</div>
      </div>

      <div class="grid cols-4 tiles-m2" style="margin-top:12px">
        ${[["Signal changes", sigs.length, ""], ["Turned to a buy signal", bull, "Now Buy / hold or Buy the dip"],
          ["Turned bearish", bear, "Now Avoid or Breaking down"], ["Moves of 5% or more", moves, "In a single day"]]
          .map(([l, v, sub]) => `<div class="card tile"><span class="label">${l}</span><div class="value">${v}</div><span class="muted small">${sub || spanLabel}</span></div>`).join("")}
      </div>

      <div class="card" style="margin-top:16px">
        ${scopeEmpty ? `<p class="muted">${scopeEmpty}</p>` : feed.length ? Object.entries(byDate).map(([d, list]) => `
          <h3 class="alert-date">${niceDate(d, true)} <span class="muted small">· ${list.length} alert${list.length === 1 ? "" : "s"}</span></h3>
          <ul class="alert-list">${list.map((a) => alertRow(a)).join("")}</ul>`).join("")
          : `<p class="muted">No alerts of these types ${spanLabel}.</p>`}
      </div>

      <details class="card" style="margin-top:16px"><summary><b>What each alert means</b></summary>
        <dl class="thesis" style="margin-top:12px">
          <dt>Signal change</dt><dd>The stock's timing signal (see any stock page) is different from the previous close. Signals use the 50/200-day averages and 14-day RSI.</dd>
          <dt>Golden / death cross</dt><dd>The 50-day average crossed above (golden) or below (death) the 200-day average: a slow, widely watched trend change.</dd>
          <dt>200-day average</dt><dd>The price closed back above, or fell below, its 200-day average.</dd>
          <dt>RSI extremes</dt><dd>14-day RSI moved above 70 (overbought: risky to chase) or below 30 (oversold).</dd>
          <dt>Big move</dt><dd>The stock closed 5% or more up or down in one day. Check the news before reacting.</dd>
          <dt>52-week high</dt><dd>Highest close of the past year. Strength tends to persist, but it is also when chasing feels easiest.</dd>
          <dt>Insider buy</dt><dd>An executive or director bought shares on the open market with their own money.</dd>
          <dt>Estimate cut / raise</dt><dd>Analysts' average earnings-per-share estimate for next fiscal year fell, or rose, 2% or more in a week. Big funds watch this closely: stock prices
            tend to follow the direction of estimate changes. The alert shows how many analysts actually revised down or up, because the average can also move when one stops covering the stock.</dd>
        </dl>
        <p class="muted small">Backtests on each stock page show how these timing rules would have done; for most stocks, plain buy &amp; hold did as well or better.</p>
      </details>`;
  }

  /** Count shown next to "Alerts" in the nav: personal alerts that need attention. */
  async function badge() {
    try {
      const s = await SS.summary();
      const n = personal(s).items.length;
      for (const el of [document.getElementById("alert-badge"), document.getElementById("alert-badge-m")]) {
        if (!el) continue;
        el.textContent = n; el.hidden = !n; el.title = `${n} alert${n === 1 ? "" : "s"} for your watchlist and paper portfolio`;
        el.setAttribute("aria-label", el.title);
      }
    } catch { /* data not loaded; leave the badge hidden */ }
  }

  window.alertsPage = alertsPage;
  window.Alerts = { personal, alertRow, badge, niceDate, plain, TYPES };
})();
