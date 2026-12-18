/* Paper portfolio: trade with fake money at real closing prices and track the result against
   putting the same money in the S&P 500 (SPY). Everything is saved in this browser only
   (localStorage); use "Copy backup" to move it to another browser. */
(function () {
  const KEY = "stockscope.paper.v1";
  const BENCH = ["SPY", "QQQ", "DIA", "IWM"];
  const EPS = 1e-6;
  const hist = {};          // ticker -> {dates, close}
  let flash = "";           // one-off message shown after an action

  // ---------- storage ----------
  function loadState() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || "null");
      if (s && Array.isArray(s.portfolios)) return s;
    } catch { /* fall through */ }
    return { active: null, portfolios: [] };
  }
  function saveState(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; }
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const active = (s) => s.portfolios.find((p) => p.id === s.active) || s.portfolios[0] || null;

  // ---------- prices ----------
  async function history(t) {
    if (hist[t]) return hist[t];
    if (BENCH.includes(t)) {
      const b = await SS.load("data/benchmarks.json");
      for (const k of Object.keys(b)) hist[k] = b[k];
    } else {
      const d = await SS.load(`data/stocks/${encodeURIComponent(t)}.json`);
      hist[t] = d.history;
    }
    return hist[t];
  }
  /** Last close on or before `date` (YYYY-MM-DD), or null if the date is before the history starts. */
  function closeOn(h, date) {
    let lo = 0, hi = h.dates.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (h.dates[mid] <= date) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans < 0 ? null : { date: h.dates[ans], price: h.close[ans] };
  }

  // ---------- accounting ----------
  /**
   * Replay trades in date order. A "shadow" account puts exactly the same dollars into SPY on
   * the same days (and sells the same fraction when you sell), so the benchmark is fair even
   * when money goes in and out at different times.
   */
  function replay(p, upTo = null) {
    const txns = [...p.txns].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq));
    const st = { cash: p.start_cash, shadow: p.start_cash, holdings: {}, realized: 0, error: null };
    for (const t of txns) {
      if (upTo && t.date > upTo) break;
      const h = st.holdings[t.ticker] || (st.holdings[t.ticker] = { shares: 0, cost: 0, spy: 0, stop: null, target: null, first: t.date });
      const amount = t.shares * t.price;
      if (t.side === "buy") {
        if (amount > st.cash + 0.005) { st.error = `Not enough cash on ${t.date} to buy ${F.money(amount)} of ${t.ticker} (cash ${F.money(st.cash)}).`; break; }
        st.cash -= amount; st.shadow -= amount;
        h.shares += t.shares; h.cost += amount; h.spy += amount / t.spy_price;
        h.stop = t.stop ?? h.stop; h.target = t.target ?? null;
      } else {
        if (t.shares > h.shares + EPS) { st.error = `On ${t.date} you only held ${F.num(h.shares, 4)} shares of ${t.ticker}.`; break; }
        const f = Math.min(1, t.shares / h.shares);
        st.cash += amount; st.shadow += h.spy * f * t.spy_price;
        st.realized += amount - h.cost * f;
        h.shares -= t.shares; h.cost *= 1 - f; h.spy *= 1 - f;
        if (h.shares < EPS) delete st.holdings[t.ticker];
      }
    }
    return st;
  }

  async function valueSeries(p) {
    if (!p.txns.length) return null;
    const spy = await history("SPY");
    const tickers = [...new Set(p.txns.map((t) => t.ticker))];
    await Promise.all(tickers.map(history));
    const first = p.txns.reduce((m, t) => (t.date < m ? t.date : m), "9999");
    const dates = spy.dates.filter((d) => d >= first);
    const value = [], bench = [];
    for (const d of dates) {
      const st = replay(p, d);
      let v = st.cash, b = st.shadow;
      for (const [t, h] of Object.entries(st.holdings)) {
        v += h.shares * (closeOn(hist[t], d)?.price ?? 0);
        b += h.spy * closeOn(spy, d).price;
      }
      value.push(+v.toFixed(2)); bench.push(+b.toFixed(2));
    }
    return { dates, value, bench };
  }

  // ---------- presets from the Google Sheet ----------
  const PRESETS = {
    papertest: {
      name: "1-week Paper Test (Nov 30, 2026)", cash: 10000, date: "2026-11-30",
      note: "From the sheet's Paper Test tab: 10 stocks across 6 categories, only BUY signals.",
      buys: [["AMZN", 1200, 206.86], ["MSFT", 1100, 391.5], ["META", 900, 477.36], ["CRWD", 800, 154.77], ["ANET", 900, 119.77],
        ["LLY", 1100, 1110.73], ["JAZZ", 700, 201.03], ["LNG", 1100, 253.9], ["XOM", 1000, 135.91], ["ECL", 1200, 270.52]],
    },
    playground: {
      name: "1% playground: high-risk picks", cash: 1000, date: "2026-11-30", stopPct: 0.13, targetPct: 0.25,
      note: "From the sheet's 1% portfolio playground tab: sell each at +25% or -13%.",
      buys: [["NVDA", 400], ["AMD", 250], ["SOFI", 350]],
    },
  };
  async function loadPreset(key) {
    const pr = PRESETS[key];
    const spy = await history("SPY");
    const sp = closeOn(spy, pr.date);
    const p = { id: uid(), name: pr.name, start_cash: pr.cash, created: new Date().toISOString().slice(0, 10), txns: [] };
    let seq = 0;
    for (const [t, dollars, stopPrice] of pr.buys) {
      const c = closeOn(await history(t), pr.date);
      if (!c) continue;
      p.txns.push({ id: uid(), seq: seq++, date: c.date, ticker: t, side: "buy", shares: dollars / c.price, price: c.price,
        spy_price: sp.price, stop: stopPrice ?? (pr.stopPct ? c.price * (1 - pr.stopPct) : null),
        target: pr.targetPct ? c.price * (1 + pr.targetPct) : null, note: pr.note });
    }
    return p;
  }

  // ---------- page ----------
  window.portfolioPage = async function (app, params) {
    const sum = await SS.summary();
    const meta = Object.fromEntries(sum.stocks.map((r) => [r.ticker, r]));
    for (const b of sum.benchmarks) meta[b.ticker] = { ticker: b.ticker, company: `${b.name} index fund`, category: "Index funds", price: b.price };
    const tickers = [...BENCH, ...sum.stocks.map((r) => r.ticker).sort()];
    const asOf = sum.as_of;
    let state = loadState();

    const wantBuy = (params.get("buy") || "").toUpperCase();
    if (wantBuy && !state.portfolios.length) {
      const p = { id: uid(), name: "My paper portfolio", start_cash: 10000, created: asOf, txns: [] };
      state = { active: p.id, portfolios: [p] }; saveState(state);
    }
    const p = active(state);

    if (!p) {
      app.innerHTML = `
        <h1>Paper portfolio</h1>
        <p class="muted" style="max-width:760px">Practice with fake money at real closing prices, and see whether your picks beat simply
          putting the same dollars into an S&amp;P 500 index fund. Saved in this browser only.</p>
        <div class="card empty-state">
          <h2>Start a portfolio</h2>
          <p class="muted">Start from scratch, or load one of the experiments from the Growth Stocks sheet.</p>
          <div class="form" style="max-width:520px;margin:12px auto;grid-template-columns:1fr 1fr">
            <label>Name<input id="np-name" value="My paper portfolio"></label>
            <label>Starting cash ($)<input id="np-cash" type="number" min="100" step="100" value="10000"></label>
          </div>
          <button class="btn primary" id="np-go">Create portfolio</button>
          <p class="muted small" style="margin-top:18px">Or load from the sheet:</p>
          <button class="btn" data-preset="papertest">1-week Paper Test ($10,000)</button>
          <button class="btn" data-preset="playground">1% playground ($1,000)</button>
        </div>`;
      bindCreate(app, state);
      return;
    }

    const st = replay(p);
    const priceNow = (t) => meta[t]?.price ?? closeOn(hist[t] || { dates: [], close: [] }, asOf)?.price ?? 0;
    const spyNow = meta.SPY.price;
    const rows = Object.entries(st.holdings).map(([t, h]) => {
      const price = priceNow(t), value = h.shares * price;
      const status = h.stop && price <= h.stop ? ["critical", "!!", "Below stop"]
        : h.target && price >= h.target ? ["good", "✓", "Hit target"] : ["good", "–", "Hold"];
      return { t, h, price, value, gain: value - h.cost, gainPct: value / h.cost - 1, status };
    }).sort((a, b) => b.value - a.value);
    const invested = rows.reduce((a, r) => a + r.value, 0);
    const total = st.cash + invested;
    const benchTotal = st.shadow + rows.reduce((a, r) => a + r.h.spy * spyNow, 0);
    const ret = total / p.start_cash - 1, benchRet = benchTotal / p.start_cash - 1;
    rows.forEach((r) => { r.weight = r.value / total; });

    // allocation by category + checks
    const cats = {};
    rows.forEach((r) => { const c = meta[r.t]?.category || "Other"; cats[c] = (cats[c] || 0) + r.value; });
    if (st.cash > 0.005) cats.Cash = st.cash;
    const catRows = Object.entries(cats).sort((a, b) => b[1] - a[1]);
    const riskRows = rows.filter((r) => F.ok(meta[r.t]?.risk_score));
    const riskW = riskRows.reduce((a, r) => a + r.value, 0);
    const avgRisk = riskW ? riskRows.reduce((a, r) => a + meta[r.t].risk_score * r.value, 0) / riskW : null;
    const checks = [];
    const bigCat = catRows.find(([c, v]) => c !== "Cash" && c !== "Index funds" && v / total > 0.4);
    if (bigCat) checks.push(["serious", "!", `${F.pct(bigCat[1] / total, 0, false)} in ${bigCat[0]}. The Paper Test rule was at most 40% in one category.`]);
    const bigPos = rows.find((r) => r.weight > 0.25 && !BENCH.includes(r.t));
    if (bigPos) checks.push(["serious", "!", `${bigPos.t} is ${F.pct(bigPos.weight, 0, false)} of the portfolio. One bad quarter would hurt a lot.`]);
    const below = rows.filter((r) => r.status[2] === "Below stop");
    if (below.length) checks.push(["critical", "!!", `${below.map((r) => r.t).join(", ")} ${below.length > 1 ? "are" : "is"} below the stop-loss you set. Your rule says sell.`]);
    const hitT = rows.filter((r) => r.status[2] === "Hit target");
    if (hitT.length) checks.push(["good", "✓", `${hitT.map((r) => r.t).join(", ")} reached the sell target.`]);
    const ai = rows.filter((r) => /^AI /.test(meta[r.t]?.category || "")).reduce((a, r) => a + r.value, 0);
    if (ai / total > 0.5) checks.push(["warning", "!", "More than half is in AI chips or AI cloud. These tend to fall together."]);
    if (rows.length && rows.length < 5 && !rows.some((r) => BENCH.includes(r.t))) checks.push(["warning", "!", `Only ${rows.length} stock${rows.length > 1 ? "s" : ""}. Fewer than 5 is a concentrated bet.`]);
    if (rows.length && !checks.some((c) => c[0] !== "good")) checks.push(["good", "✓", "No concentration warnings."]);

    const txns = [...p.txns].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.seq - a.seq));
    const startDate = p.txns.length ? p.txns.reduce((m, t) => (t.date < m ? t.date : m), "9999") : null;

    app.innerHTML = `
      <div class="toolbar">
        <h1 style="margin:0 12px 0 0">Paper portfolio</h1>
        <select id="pf-select" class="btn" aria-label="Choose portfolio">${state.portfolios.map((x) => `<option value="${x.id}" ${x.id === p.id ? "selected" : ""}>${F.esc(x.name)}</option>`).join("")}</select>
        <button class="btn small" id="pf-new">+ New</button>
        <button class="btn small" id="pf-rename">Rename</button>
        <button class="btn small danger" id="pf-delete">Delete</button>
      </div>
      ${flash ? `<p class="notice">${flash}</p>` : ""}
      <p class="muted small">Started with ${F.money(p.start_cash, 0)}${startDate ? ` · first trade ${F.esc(startDate)}` : ""} · prices are closing prices as of ${F.esc(asOf)}, adjusted for dividends.
        Saved in this browser only.</p>

      <div class="grid cols-4">
        <div class="card tile"><span class="label">Portfolio value</span><span class="value">${F.money(total)}</span>
          <span class="delta">${F.delta(ret, 2)} · ${total - p.start_cash >= 0 ? "+" : "-"}${F.money(Math.abs(total - p.start_cash))}</span></div>
        <div class="card tile"><span class="label">Same trades in the S&amp;P 500 (SPY)</span><span class="value">${F.money(benchTotal)}</span>
          <span class="delta">${F.delta(benchRet, 2)}</span></div>
        <div class="card tile"><span class="label">${ret >= benchRet ? "Beating" : "Trailing"} the S&amp;P 500 by</span>
          <span class="value">${F.delta(ret - benchRet, 2).replace("%", " pts")}</span><span class="delta muted">percentage points</span></div>
        <div class="card tile"><span class="label">Cash</span><span class="value">${F.money(st.cash)}</span>
          <span class="delta muted">${rows.length} position${rows.length === 1 ? "" : "s"}${F.ok(avgRisk) ? ` · avg risk ${avgRisk.toFixed(1)}/10` : ""} · realized ${F.money(st.realized)}</span></div>
      </div>

      <div class="grid cols-3" style="margin-top:16px">
        <div class="card span-2">
          <h2>Value over time</h2>
          <div class="legend"><span><span class="key" style="background:var(--series-1)"></span>Your portfolio</span>
            <span><span class="key" style="background:var(--series-2)"></span>Same money in SPY</span></div>
          <div id="pf-chart"><p class="muted">Loading…</p></div>
        </div>
        <div class="card" id="trade-card">
          <h2>Trade</h2>
          <form class="form" id="trade" style="grid-template-columns:1fr 1fr" autocomplete="off">
            <label>Action<select id="t-side"><option value="buy">Buy</option><option value="sell">Sell</option></select></label>
            <label>Ticker<input id="t-ticker" list="t-list" placeholder="e.g. NVDA" value="${F.esc(wantBuy)}" required></label>
            <datalist id="t-list">${tickers.map((t) => `<option value="${t}">${F.esc(meta[t]?.company || "")}</option>`).join("")}</datalist>
            <label>Amount in<select id="t-mode"><option value="usd">Dollars</option><option value="shares">Shares</option><option value="all">All shares</option></select></label>
            <label>Amount<input id="t-amount" type="number" min="0" step="any" placeholder="1000"></label>
            <label>Trade date<input id="t-date" type="date" value="${asOf}" max="${asOf}" min="${(hist.SPY?.dates || [])[0] || "2021-12-20"}"></label>
            <label class="buy-only">Stop-loss % below<input id="t-stop" type="number" min="0" max="90" step="1" placeholder="auto"></label>
            <label class="buy-only">Sell target % above<input id="t-target" type="number" min="0" step="1" placeholder="none"></label>
            <label style="grid-column:1/-1">Why (optional)<input id="t-note" placeholder="Write down why you're making this trade"></label>
          </form>
          <div class="preview" id="t-preview">Pick a ticker and an amount.</div>
          <button class="btn primary" id="t-submit" style="margin-top:12px;width:100%" disabled>Place paper trade</button>
          <p class="muted small" style="margin-top:8px">Trades fill at that day's close. Pick an earlier date to test an idea in the past.</p>
        </div>
      </div>

      <div class="card" style="margin-top:16px">
        <h2>Holdings</h2>
        ${rows.length ? `<div class="table-wrap"><table>
          <thead><tr><th>Stock</th><th class="r">Shares</th><th class="r">Avg cost</th><th class="r">Price</th><th class="r">Value</th><th class="r">Gain</th><th class="r">Weight</th>
            <th class="r">Stop</th><th class="r">Target</th><th>Status</th><th>Signal today</th><th></th></tr></thead>
          <tbody>${rows.map((r) => `<tr>
            <td>${BENCH.includes(r.t) ? `<b>${r.t}</b>` : SS.link(r.t)} <span class="co">${F.esc(meta[r.t]?.company || "")}</span></td>
            <td class="r num">${F.num(r.h.shares, r.h.shares < 10 ? 4 : 2)}</td><td class="r num">${F.money(r.h.cost / r.h.shares)}</td>
            <td class="r num">${F.money(r.price)}</td><td class="r num">${F.money(r.value)}</td>
            <td class="r">${F.delta(r.gainPct)} <div class="small num muted">${r.gain >= 0 ? "+" : "-"}${F.money(Math.abs(r.gain))}</div></td>
            <td class="r num">${F.pct(r.weight, 1, false)}</td>
            <td class="r num">${r.h.stop ? F.money(r.h.stop) : "—"}</td><td class="r num">${r.h.target ? F.money(r.h.target) : "—"}</td>
            <td><span class="status s-${r.status[0]}"><span class="icon" aria-hidden="true">${r.status[1]}</span>${r.status[2]}</span></td>
            <td>${F.signal(meta[r.t]?.signal, true)}</td>
            <td><button class="btn small" data-sell="${r.t}">Sell</button></td></tr>`).join("")}</tbody></table></div>`
          : '<p class="muted">No positions yet. Use the Trade box to buy something.</p>'}
      </div>

      <div class="grid cols-2" style="margin-top:16px">
        <div class="card">
          <h2>Allocation by category</h2>
          ${catRows.map(([c, v]) => `<div class="alloc-row"><span>${F.esc(c)}</span>
            <div class="bar-track"><div class="bar-fill" style="width:${(v / total) * 100}%;background:${c === "Cash" ? "var(--text-2)" : "var(--series-1)"}"></div></div>
            <span class="num r" style="text-align:right">${F.pct(v / total, 0, false)}</span></div>`).join("")}
          <h3 style="margin-top:16px">Checks</h3>
          ${checks.length ? checks.map(([s, i, t]) => `<p class="small"><span class="status s-${s}"><span class="icon" aria-hidden="true">${i}</span></span> ${F.esc(t)}</p>`).join("") : '<p class="muted small">Buy something to see checks.</p>'}
        </div>
        <div class="card">
          <h2>Trade history</h2>
          ${txns.length ? `<div class="table-wrap" style="max-height:420px"><table><thead><tr><th>Date</th><th></th><th>Ticker</th><th class="r">Shares</th><th class="r">Price</th><th class="r">Amount</th><th></th></tr></thead>
            <tbody>${txns.map((t) => `<tr title="${F.esc(t.note || "")}"><td class="num">${t.date}</td>
              <td><span class="${t.side === "buy" ? "up" : "down"}">${t.side === "buy" ? "▲ Buy" : "▼ Sell"}</span></td>
              <td><b>${F.esc(t.ticker)}</b>${t.note ? `<span class="muted small note-cell">${F.esc(t.note)}</span>` : ""}</td>
              <td class="r num">${F.num(t.shares, 4)}</td><td class="r num">${F.money(t.price)}</td><td class="r num">${F.money(t.shares * t.price)}</td>
              <td><button class="btn small" data-undo="${t.id}" title="Remove this trade">Undo</button></td></tr>`).join("")}</tbody></table></div>`
            : '<p class="muted">No trades yet.</p>'}
          <details class="backup" style="margin-top:14px"><summary>Back up or restore</summary>
            <p class="small muted">Portfolios live in this browser only. Copy a backup to keep them or move them to another browser.</p>
            <button class="btn small" id="bk-copy">Copy backup</button>
            <div class="form" style="grid-template-columns:1fr;margin-top:10px"><label>Paste a backup to restore (replaces all portfolios)<textarea id="bk-text"></textarea></label></div>
            <button class="btn small" id="bk-restore" style="margin-top:8px">Restore</button> <span class="small" id="bk-msg"></span>
          </details>
        </div>
      </div>`;
    flash = "";

    const rerender = (msg) => { flash = msg || ""; window.portfolioPage(app, new URLSearchParams()); };
    const commit = (mutate, okMsg) => {
      const before = JSON.stringify(state);
      mutate();
      const chk = replay(active(state));
      if (chk.error) { state = JSON.parse(before); return chk.error; }
      if (!saveState(state)) return "Couldn't save: this browser blocks local storage.";
      rerender(okMsg);
      return null;
    };

    // toolbar
    document.getElementById("pf-select").addEventListener("change", (e) => { state.active = e.target.value; saveState(state); rerender(); });
    document.getElementById("pf-new").addEventListener("click", () => showCreate(app, state.portfolios));
    document.getElementById("pf-rename").addEventListener("click", (e) => {
      const btn = e.currentTarget;
      btn.outerHTML = `<input id="pf-newname" class="btn" value="${F.esc(p.name)}" aria-label="New name"> <button class="btn small primary" id="pf-savename">Save</button>`;
      document.getElementById("pf-newname").focus();
      document.getElementById("pf-savename").addEventListener("click", () => {
        const v = document.getElementById("pf-newname").value.trim();
        if (v) commit(() => { active(state).name = v; }, "Renamed.");
      });
    });
    const del = document.getElementById("pf-delete");
    del.addEventListener("click", () => {
      if (del.dataset.armed) {
        state.portfolios = state.portfolios.filter((x) => x.id !== p.id);
        state.active = state.portfolios[0]?.id || null; saveState(state); rerender(`Deleted "${F.esc(p.name)}".`);
      } else {
        del.dataset.armed = "1"; del.textContent = "Click again to delete";
        setTimeout(() => { if (del.isConnected) { delete del.dataset.armed; del.textContent = "Delete"; } }, 4000);
      }
    });

    // trade form
    const $ = (id) => document.getElementById(id);
    let quote = null;
    const sideSync = () => {
      const buy = $("t-side").value === "buy";
      document.querySelectorAll(".buy-only").forEach((x) => { x.style.display = buy ? "" : "none"; });
      $("t-mode").querySelector('[value="all"]').disabled = buy;
      if (buy && $("t-mode").value === "all") $("t-mode").value = "usd";
      $("t-amount").disabled = $("t-mode").value === "all";
    };
    const preview = async () => {
      sideSync();
      const box = $("t-preview"), btn = $("t-submit");
      btn.disabled = true; box.className = "preview"; quote = null;
      const t = $("t-ticker").value.trim().toUpperCase();
      const side = $("t-side").value, mode = $("t-mode").value, amt = parseFloat($("t-amount").value), date = $("t-date").value;
      if (!t) { box.textContent = "Pick a ticker and an amount."; return; }
      if (!tickers.includes(t)) { box.className = "preview error"; box.textContent = `${t} isn't on the research list. Try one from the dropdown, or SPY/QQQ for an index fund.`; return; }
      let h;
      try { h = await history(t); } catch { box.className = "preview error"; box.textContent = `Couldn't load prices for ${t}.`; return; }
      const c = closeOn(h, date || asOf);
      if (!c) { box.className = "preview error"; box.textContent = `No price for ${t} on or before ${date}. Prices start ${h.dates[0]}.`; return; }
      const sp = closeOn(await history("SPY"), c.date);
      const stNow = replay(p, c.date);
      const held = st.holdings[t]?.shares || 0;
      let shares = mode === "usd" ? amt / c.price : mode === "shares" ? amt : held;
      if (mode !== "all" && !(amt > 0)) { box.textContent = `${t} closed at ${F.money(c.price)} on ${c.date}. Enter an amount.`; return; }
      const cost = shares * c.price;
      let stopPct = parseFloat($("t-stop").value);
      if (!(stopPct >= 0)) {
        stopPct = BENCH.includes(t) ? 10 : null;
        if (stopPct === null) { try { stopPct = Math.round(((await SS.load(`data/stocks/${t}.json`)).signals?.stop_pct || 0.15) * 100); } catch { stopPct = 15; } }
      }
      const targetPct = parseFloat($("t-target").value);
      quote = { t, side, shares, price: c.price, date: c.date, spy: sp.price, stopPct, targetPct: targetPct > 0 ? targetPct : null };
      const dateNote = c.date !== date ? ` (${date} wasn't a trading day, so this uses the ${c.date} close)` : "";
      if (side === "buy") {
        box.innerHTML = `Buy <b>${F.num(shares, 4)}</b> shares of <b>${t}</b> at ${F.money(c.price)} = <b>${F.money(cost)}</b>${dateNote}.<br>
          Stop-loss ${F.money(c.price * (1 - stopPct / 100))} (-${stopPct}%)${quote.targetPct ? ` · target ${F.money(c.price * (1 + quote.targetPct / 100))} (+${quote.targetPct}%)` : ""}.
          Cash on that day: ${F.money(stNow.cash)}.`;
        if (cost > stNow.cash + 0.005) { box.className = "preview error"; box.innerHTML += "<br><b>Not enough cash.</b>"; return; }
      } else {
        if (!held) { box.className = "preview error"; box.textContent = `You don't hold any ${t}.`; return; }
        box.innerHTML = `Sell <b>${F.num(shares, 4)}</b> of your ${F.num(held, 4)} shares of <b>${t}</b> at ${F.money(c.price)} = <b>${F.money(cost)}</b>${dateNote}.`;
        if (shares > held + EPS) { box.className = "preview error"; box.innerHTML += "<br><b>That's more than you hold.</b>"; return; }
      }
      btn.disabled = false;
    };
    ["t-side", "t-mode", "t-ticker", "t-amount", "t-date", "t-stop", "t-target"].forEach((id) => {
      $(id).addEventListener("input", preview); $(id).addEventListener("change", preview);
    });
    $("trade").addEventListener("submit", (e) => { e.preventDefault(); if (!$("t-submit").disabled) $("t-submit").click(); });
    $("t-submit").addEventListener("click", () => {
      if (!quote) return;
      const q = quote;
      const err = commit(() => {
        const pf = active(state);
        pf.txns.push({ id: uid(), seq: pf.txns.length ? Math.max(...pf.txns.map((x) => x.seq)) + 1 : 0, date: q.date, ticker: q.t, side: q.side,
          shares: q.shares, price: q.price, spy_price: q.spy,
          stop: q.side === "buy" ? q.price * (1 - q.stopPct / 100) : null,
          target: q.side === "buy" && q.targetPct ? q.price * (1 + q.targetPct / 100) : null,
          note: $("t-note").value.trim() });
      }, `${q.side === "buy" ? "Bought" : "Sold"} ${F.num(q.shares, 4)} ${F.esc(q.t)} at ${F.money(q.price)} (${q.date} close).`);
      if (err) { $("t-preview").className = "preview error"; $("t-preview").textContent = err; }
    });
    app.querySelectorAll("[data-sell]").forEach((b) => b.addEventListener("click", () => {
      $("t-side").value = "sell"; $("t-ticker").value = b.dataset.sell; $("t-mode").value = "all"; $("t-date").value = asOf;
      preview(); $("trade-card").scrollIntoView({ behavior: "smooth", block: "center" });
    }));
    app.querySelectorAll("[data-undo]").forEach((b) => b.addEventListener("click", () => {
      const err = commit(() => { const pf = active(state); pf.txns = pf.txns.filter((x) => x.id !== b.dataset.undo); }, "Trade removed.");
      if (err) { b.closest("tr").insertAdjacentHTML("afterend", `<tr><td colspan="7" class="small down">Can't remove it: later trades depend on it. ${F.esc(err)}</td></tr>`); }
    }));
    if (wantBuy) { preview(); $("t-amount").focus(); $("trade-card").scrollIntoView({ block: "center" }); }

    // backup
    $("bk-copy").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(JSON.stringify(loadState())); $("bk-msg").textContent = "Copied."; }
      catch { $("bk-text").value = JSON.stringify(loadState()); $("bk-msg").textContent = "Couldn't reach the clipboard; the backup is in the box above. Copy it from there."; }
    });
    $("bk-restore").addEventListener("click", () => {
      try {
        const s = JSON.parse($("bk-text").value);
        if (!Array.isArray(s.portfolios) || s.portfolios.some((x) => !Array.isArray(x.txns) || !(x.start_cash > 0))) throw new Error("not a StockScope backup");
        for (const x of s.portfolios) { const e2 = replay(x).error; if (e2) throw new Error(e2); }
        state = s; state.active = s.portfolios[0]?.id || null; saveState(state); rerender("Backup restored.");
      } catch (err) { $("bk-msg").textContent = `Couldn't restore: ${err.message}`; }
    });

    // chart
    const series = await valueSeries(p);
    const box = document.getElementById("pf-chart");
    if (!box) return;
    if (!series || series.dates.length < 2) {
      box.innerHTML = `<p class="muted">${series ? "Your first trades are from the latest close, so there's one point so far. The chart fills in as prices update each weekday. Tip: pick an earlier trade date to test an idea in the past." : "Make a trade to start the chart."}</p>`;
      return;
    }
    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    Charts.lineChart(box, series.dates, [
      { name: "Your portfolio", values: series.value, color: css("--series-1"), area: true },
      { name: "Same money in SPY", values: series.bench, color: css("--series-2") },
    ], { height: 420, label: "Portfolio value vs SPY", yFormat: (v) => (v >= 10000 ? F.compact(v) : F.money(v, 0)),
      refs: [{ value: p.start_cash, label: `Starting cash ${F.money(p.start_cash, 0)}` }] });
  };

  function bindCreate(app, state, keep = []) {
    const go = (p) => {
      const s = { active: p.id, portfolios: [...keep, ...state.portfolios, p] };
      saveState(s); flash = `Created "${F.esc(p.name)}".`;
      window.portfolioPage(app, new URLSearchParams());
    };
    app.querySelector("#np-go").addEventListener("click", () => {
      const cash = parseFloat(app.querySelector("#np-cash").value);
      if (!(cash >= 100)) { app.querySelector("#np-cash").focus(); return; }
      go({ id: uid(), name: app.querySelector("#np-name").value.trim() || "My paper portfolio", start_cash: cash,
        created: new Date().toISOString().slice(0, 10), txns: [] });
    });
    app.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true; b.textContent = "Loading prices…";
      go(await loadPreset(b.dataset.preset));
    }));
  }

  function showCreate(app, keep) {
    app.innerHTML = `
      <h1>New paper portfolio</h1>
      <div class="card empty-state">
        <div class="form" style="max-width:520px;margin:12px auto;grid-template-columns:1fr 1fr">
          <label>Name<input id="np-name" value="Portfolio ${keep.length + 1}"></label>
          <label>Starting cash ($)<input id="np-cash" type="number" min="100" step="100" value="10000"></label>
        </div>
        <button class="btn primary" id="np-go">Create portfolio</button>
        <p class="muted small" style="margin-top:18px">Or load from the sheet:</p>
        <button class="btn" data-preset="papertest">1-week Paper Test ($10,000)</button>
        <button class="btn" data-preset="playground">1% playground ($1,000)</button>
        <p style="margin-top:16px"><a href="#/portfolio" id="np-cancel">Cancel</a></p>
      </div>`;
    const state = { active: null, portfolios: [] };
    bindCreate(app, state, keep);
    app.querySelector("#np-cancel").addEventListener("click", (e) => {
      e.preventDefault();
      window.portfolioPage(app, new URLSearchParams());
    });
  }
  // read-only helpers for the Alerts page
  window.Paper = { loadState, replay };
})();
