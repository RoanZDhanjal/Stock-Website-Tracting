/* Paper portfolio: trade with fake money at real closing prices and track the result against
   putting the same money in the S&P 500 (SPY). Everything is saved in this browser only
   (localStorage); use "Copy backup" to move it to another browser. */
(function () {
  // amounts that "Hide dollar amounts" (Settings) blurs; tabindex lets keyboard users peek, like pointing at it
  const H = (html) => `<span class="money" tabindex="-1">${html}</span>`;
  const M = (...a) => H(F.money(...a));
  // dollar amounts inside a sentence (messages, previews): blur just the amounts, not the words around them
  const priv = (html) => String(html).replace(/-?\$[\d,]+(?:\.\d+)?[KMBT]?/g, (m) => H(m));
  const SH = (n) => (+n).toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 2 : 4 });
  const KEY = "stockscope.paper.v1";
  const BENCH = ["SPY", "QQQ", "DIA", "IWM"];
  const EPS = 1e-6;
  const hist = {};          // ticker -> {dates, close}
  const research = new Set();   // tickers with a full stock page (data/stocks/T.json)
  const extra = new Map();      // popular stocks/ETFs with price history only (data/prices/T.json)
  let flash = "";           // one-off message shown after an action

  // ---------- storage ----------
  function loadState() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || "null");
      if (s && Array.isArray(s.portfolios)) {   // a hand-edited backup can lack parts: never let it break the page
        s.portfolios = s.portfolios.filter((x) => x && typeof x === "object" && x.id && x.start_cash > 0)
          .map((x) => ({ ...x, name: String(x.name || "My paper portfolio"), txns: Array.isArray(x.txns) ? x.txns : [] }));
        return s;
      }
    } catch { /* fall through */ }
    return { active: null, portfolios: [] };
  }
  // another tab saved: redraw from what it saved, so this tab's next trade can't write over it
  if (typeof window !== "undefined") window.addEventListener("storage", (e) => {
    if (e.key !== KEY || !/^#\/portfolio/.test(location.hash)) return;
    const app = document.getElementById("app");
    if (!app) return;
    // keep a half-typed trade: redraw, then put the fields back and refresh the preview
    const ids = ["t-side", "t-mode", "t-ticker", "t-amount", "t-date", "t-stop", "t-target", "t-note"];
    const kept = ids.map((id) => [id, document.getElementById(id)?.value]);
    const focus = document.activeElement?.id;
    Promise.resolve(window.portfolioPage(app, new URLSearchParams())).then(() => {
      let typed = false;
      for (const [id, v] of kept) { const el = document.getElementById(id); if (el && v != null && el.value !== v) { el.value = v; typed = true; } }
      if (typed) document.getElementById("t-ticker")?.dispatchEvent(new Event("change"));
      if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
    });
  });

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
    } else if (extra.has(t)) {
      const d = await SS.load(`data/prices/${encodeURIComponent(t)}.json`);
      hist[t] = { dates: d.dates, close: d.close };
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
        if (amount > st.cash + 0.005) { st.error = `Not enough cash on ${F.date(t.date)} to buy ${F.money(amount)} of ${t.ticker} (cash ${F.money(st.cash)}).`; break; }
        st.cash -= amount; st.shadow -= amount;
        h.shares += t.shares; h.cost += amount; h.spy += amount / t.spy_price;
        h.stop = t.stop ?? h.stop; h.target = t.target ?? h.target;   // adding to a position keeps its sell target
      } else {
        if (t.shares > h.shares + EPS) { st.error = `On ${F.date(t.date)} you only held ${SH(h.shares)} shares of ${t.ticker}.`; break; }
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

  // ---------- sample portfolio ----------
  const SAMPLE = { cash: 10000, stopPct: 0.15,
    buys: [["SPY", 3000], ["NVDA", 1500], ["MSFT", 1500], ["LLY", 1000], ["COST", 1000], ["XOM", 1000], ["CRWD", 1000]] };
  /** $10,000 spread over an index fund and six stocks, bought one year before the latest close. */
  async function loadSample(asOf) {
    const d = new Date(asOf + "T12:00:00"); d.setFullYear(d.getFullYear() - 1);
    const date = d.toISOString().slice(0, 10);
    const sp = closeOn(await history("SPY"), date);
    const p = { id: uid(), name: "Sample portfolio", start_cash: SAMPLE.cash, created: asOf, txns: [] };
    let seq = 0;
    for (const [t, dollars] of SAMPLE.buys) {
      const c = closeOn(await history(t), date);
      if (!c) continue;
      p.txns.push({ id: uid(), seq: seq++, date: c.date, ticker: t, side: "buy", shares: dollars / c.price, price: c.price,
        spy_price: sp.price, stop: c.price * (1 - SAMPLE.stopPct), target: null, note: "Sample: bought a year ago" });
    }
    return p;
  }

  // ---------- import ----------
  /**
   * Price the rows Importer.readRows found and turn them into trades. Rows without a date use
   * opts.defaultDate; rows without a price fill at that day's close (or always, if !opts.usePrices).
   * Returns { txns, skipped } and never throws for a bad row: it explains it in `skipped` instead.
   */
  async function buildTrades(rows, opts) {
    const spy = await history("SPY");
    const held = {};
    for (const t of opts.existing || []) held[t.ticker] = (held[t.ticker] || 0) + (t.side === "buy" ? t.shares : -t.shares);
    const sorted = rows.map((r) => ({ ...r, dated: !!r.date, date: r.date || opts.defaultDate })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.line - b.line));
    const txns = [], skipped = [];
    let seq = opts.startSeq || 0;
    for (const r of sorted) {
      const skip = (reason) => skipped.push({ line: r.line, ticker: r.ticker, reason });
      if (r.date > opts.asOf) { skip(`Dated ${r.date}, after the latest close (${opts.asOf})`); continue; }
      if (!covered(r.ticker)) { skip(`No price data for ${r.ticker} on StockScope yet`); continue; }
      let h;
      try { h = await history(r.ticker); } catch { skip(`Couldn't load prices for ${r.ticker}`); continue; }
      const c = closeOn(h, r.date), sp = c && closeOn(spy, c.date);
      if (!c || !sp) { skip(`${r.date} is before the price history starts (${h.dates[0]})`); continue; }
      // the file's own price: a price column, or a total cost divided by the shares ("Cost basis")
      const filePrice = r.price || (r.shares > 0 && r.amount > 0 ? r.amount / r.shares : null);
      const price = opts.usePrices && filePrice ? filePrice : c.price;
      let shares = r.shares ?? (r.amount ? r.amount / price : null);
      const have = held[r.ticker] || 0;
      if (r.side === "sell") {
        if (shares === null) shares = have;               // "sell" with no amount = sell everything
        if (have < EPS) { skip(`Sells ${r.ticker} but none is held on ${F.date(c.date)}`); continue; }
        if (shares > have + EPS) { skip(`Sells ${SH(shares)} ${r.ticker} but only ${SH(have)} held on ${F.date(c.date)}`); continue; }
      }
      if (!(shares > 0)) { skip("No shares or amount"); continue; }
      // importing the same file twice shouldn't double every trade
      if ((opts.existing || []).some((e) => e.date === c.date && e.ticker === r.ticker && e.side === r.side && Math.abs(e.shares - shares) < 1e-6)) {
        skip("Already in this portfolio (same day, stock and number of shares)"); continue;
      }
      const level = (x, dir) => (x ? (x.pct ? price * (1 + dir * x.value) : x.value) : null);
      held[r.ticker] = have + (r.side === "buy" ? shares : -shares);
      txns.push({ id: uid(), seq: seq++, date: c.date, ticker: r.ticker, side: r.side, shares, price, spy_price: sp.price,
        stop: r.side === "buy" ? level(r.stop, -1) : null, target: r.side === "buy" ? level(r.target, 1) : null,
        note: r.note || "", src: opts.src || "import",
        // a holding with its old cost but no purchase date: its S&P 500 comparison can't be fair
        ...(!r.dated && price !== c.price ? { undated: true } : {}) });
    }
    return { txns, skipped };
  }
  /** Smallest starting cash that never goes negative for these trades (rounded up to the dollar). */
  function cashNeeded(txns) {
    let cash = 0, low = 0;
    for (const t of [...txns].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq))) {
      cash += (t.side === "buy" ? -1 : 1) * t.shares * t.price;
      low = Math.min(low, cash);
    }
    return Math.max(1, Math.ceil(-low));
  }

  /** Re-read a linked sheet and replace the trades that came from it. Returns a message for the page. */
  async function syncLinked(state, p, asOf) {
    const src = p.source;
    const read = Importer.readRows(await Importer.fetchSheet(src.url, src.tab));
    if (read.error) throw new Error(read.error);
    const own = p.txns.filter((t) => t.src !== "sheet");
    const built = await buildTrades(read.rows, { defaultDate: src.defaultDate || asOf, usePrices: src.usePrices, asOf, src: "sheet",
      startSeq: own.reduce((m, t) => Math.max(m, t.seq + 1), 0) });
    const next = { ...p, txns: [...own, ...built.txns], source: { ...src, synced: new Date().toISOString(), skipped: built.skipped.length } };
    if (src.cash === "auto") next.start_cash = cashNeeded(next.txns);
    const err = replay(next).error;
    if (err) throw new Error(`${err} Raise the starting cash or fix the sheet.`);
    Object.assign(p, next);
    saveState(state);
    return `Synced from your sheet: ${built.txns.length} trade${built.txns.length === 1 ? "" : "s"}${built.skipped.length ? `, ${built.skipped.length} row${built.skipped.length === 1 ? "" : "s"} skipped` : ""}.`;
  }

  /** Everything the page knows about each ticker it can price, keyed by ticker. */
  function buildMeta(sum) {
    const meta = Object.fromEntries(sum.stocks.map((r) => [r.ticker, r]));
    sum.stocks.forEach((r) => research.add(r.ticker));
    for (const e of sum.extra || []) {
      extra.set(e.ticker, e);
      meta[e.ticker] = { ticker: e.ticker, company: e.name, category: e.kind === "fund" ? "Funds & ETFs" : "Other stocks", price: e.price, ended: e.ended };
    }
    for (const b of sum.benchmarks) meta[b.ticker] = { ticker: b.ticker, company: `${b.name} index fund`, category: "Funds & ETFs", price: b.price };
    return meta;
  }
  const covered = (t) => BENCH.includes(t) || research.has(t) || extra.has(t);
  const tickerCell = (t, meta) => `${research.has(t) ? SS.link(t) : `<b>${F.esc(t)}</b>`} <span class="co">${F.esc(meta[t]?.company || "")}</span>`;

  // ---------- page ----------
  window.portfolioPage = async function (app, params) {
    const sum = await SS.summary();
    const meta = buildMeta(sum);
    const tickers = [...BENCH, ...sum.stocks.map((r) => r.ticker), ...[...extra.keys()].filter((t) => !extra.get(t).ended)].sort();
    const asOf = sum.as_of;
    let state = loadState();

    if (params.get("import")) return showImport(app, state, params.get("import") === "add" && active(state) ? "add" : "new", meta, asOf);

    const wantBuy = (params.get("buy") || "").toUpperCase();
    if (wantBuy && !state.portfolios.length) {
      const p = { id: uid(), name: "My paper portfolio", start_cash: 10000, created: asOf, txns: [] };
      state = { active: p.id, portfolios: [p] }; saveState(state);
      flash = `Made "${p.name}" with ${F.money(p.start_cash, 0)} of pretend money so you can try ${F.esc(wantBuy)}.`;
    } else if (wantBuy) flash = "";
    const p = active(state);

    if (!p) {
      app.innerHTML = `
        <h1>Paper portfolio</h1>
        <p class="muted" style="max-width:760px">Practice with pretend money at real closing prices, and see whether your picks beat simply
          putting the same dollars into an S&amp;P 500 index fund. Saved in this browser only.</p>
        ${createHtml("My paper portfolio")}`;
      bindCreate(app, state, [], asOf);
      return;
    }

    const st = replay(p);
    const priceNow = (t) => meta[t]?.price ?? closeOn(hist[t] || { dates: [], close: [] }, asOf)?.price ?? 0;
    const spyNow = meta.SPY.price;
    const rows = Object.entries(st.holdings).map(([t, h]) => {
      const price = priceNow(t), value = h.shares * price;
      const status = meta[t]?.ended ? ["warning", "!", "Stopped trading"]
        : h.stop && price <= h.stop ? ["critical", "!!", "Below stop"]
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
    if (bigCat) checks.push(["serious", "!", `${F.pct(bigCat[1] / total, 0, false)} in ${bigCat[0]}. A common rule of thumb is at most 40% in one area.`]);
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

    const undated = new Set(p.txns.filter((t) => t.undated).map((t) => t.ticker)).size;
    const txns = [...p.txns].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.seq - a.seq));
    const startDate = p.txns.length ? p.txns.reduce((m, t) => (t.date < m ? t.date : m), "9999") : null;

    app.innerHTML = `
      <div class="toolbar">
        <h1 style="margin:0 12px 0 0">Paper portfolio</h1>
        <select id="pf-select" class="btn" aria-label="Choose portfolio">${state.portfolios.map((x) => `<option value="${x.id}" ${x.id === p.id ? "selected" : ""}>${F.esc(x.name)}</option>`).join("")}</select>
        <button class="btn small" id="pf-new">+ New</button>
        <a class="btn small" href="#/portfolio?import=add">Import</a>
        <button class="btn small" id="pf-rename">Rename</button>
        <button class="btn small danger" id="pf-delete">Delete</button>
        <button class="btn small" id="pf-privacy" aria-pressed="${!!(window.Prefs && Prefs.privacy())}">${window.Prefs && Prefs.privacy() ? "Show amounts" : "Hide amounts"}</button>
      </div>
      ${flash ? `<p class="notice pf-flash" role="status">${priv(flash)}</p>` : ""}
      ${p.source ? `<p class="linked small"><span class="status s-good"><span class="icon" aria-hidden="true">↻</span></span>
        Linked to a Google Sheet${p.source.tab ? ` (tab "${F.esc(p.source.tab)}")` : ""}. Refreshes when you open this page${p.source.synced ? `; last read ${F.esc(new Date(p.source.synced).toLocaleString())}` : ""}${p.source.skipped ? `, ${p.source.skipped} row${p.source.skipped === 1 ? "" : "s"} skipped` : ""}.
        <button class="btn small" id="pf-sync">Refresh now</button> <a href="${F.esc(p.source.url)}" target="_blank" rel="noopener noreferrer">Open sheet</a>
        <button class="btn small" id="pf-unlink" title="Keep the trades but stop refreshing from the sheet">Unlink</button></p>` : ""}
      <p class="muted small">Started with ${M(p.start_cash, 0)}${startDate ? ` · first trade ${F.date(startDate)}` : ""} · ${Live.stamp(sum).replace(/^./, (c) => c.toLowerCase())}, trades and history adjusted for dividends.
        Saved in this browser only.</p>

      <div class="grid cols-4">
        <div class="card tile"><span class="label">Portfolio value</span><span class="value">${M(total)}</span>
          <span class="delta">${F.delta(ret, 2)} · ${total - p.start_cash >= 0 ? "+" : "-"}${M(Math.abs(total - p.start_cash))}</span></div>
        <div class="card tile"><span class="label">Same trades in the S&amp;P 500 (SPY)</span><span class="value">${M(benchTotal)}</span>
          <span class="delta">${F.delta(benchRet, 2)}</span></div>
        ${!p.txns.length ? `<div class="card tile"><span class="label">Compared with the S&amp;P 500</span><span class="value muted">—</span>
            <span class="delta muted">Shows after your first trade</span></div>`
          : undated ? `<div class="card tile"><span class="label">Compared with the S&amp;P 500</span><span class="value muted">—</span>
            <span class="delta muted">${undated} holding${undated === 1 ? " has" : "s have"} a cost but no purchase date, so there's no fair comparison. Add dates to the file and import again.</span></div>`
          : `<div class="card tile"><span class="label">${ret >= benchRet ? "Beating" : "Trailing"} the S&amp;P 500 by</span>
          <span class="value">${F.delta(ret - benchRet, 2).replace("%", " pts")}</span><span class="delta muted">percentage points</span></div>`}
        <div class="card tile"><span class="label">Cash</span><span class="value">${M(st.cash)}</span>
          <span class="delta muted">${rows.length} position${rows.length === 1 ? "" : "s"}${F.ok(avgRisk) ? ` · avg risk ${avgRisk.toFixed(1)}/10` : ""} · realized ${M(st.realized)}</span></div>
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
          <p class="muted small" style="margin-top:8px">Trades fill at that day's close, up to the latest one (${F.date(asOf, true)}). Pick an earlier date to test an idea in the past.</p>
        </div>
      </div>

      <div class="card" style="margin-top:16px">
        <h2>Holdings</h2>
        ${rows.length ? `<div class="table-wrap pf-holdings"><table>
          <thead><tr><th>Stock</th><th class="r">Shares</th><th class="r">Avg cost</th><th class="r">Price</th><th class="r">Value</th><th class="r">Gain</th><th class="r">Weight</th>
            <th class="r">Stop</th><th class="r">Target</th><th>Status</th><th>Signal</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>${rows.map((r) => `<tr>
            <td>${tickerCell(r.t, meta)}</td>
            <td class="r num">${H(F.num(r.h.shares, r.h.shares < 10 ? 4 : 2))}</td><td class="r num">${M(r.h.cost / r.h.shares)}</td>
            <td class="r num">${M(r.price)}</td><td class="r num">${M(r.value)}</td>
            <td class="r">${F.delta(r.gainPct)} <div class="small num muted">${r.gain >= 0 ? "+" : "-"}${M(Math.abs(r.gain))}</div></td>
            <td class="r num">${F.pct(r.weight, 1, false)}</td>
            <td class="r num">${r.h.stop ? M(r.h.stop) : "—"}</td><td class="r num">${r.h.target ? M(r.h.target) : "—"}</td>
            <td><span class="status s-${r.status[0]}"><span class="icon" aria-hidden="true">${r.status[1]}</span>${r.status[2]}</span></td>
            <td>${F.signal(meta[r.t]?.signal, true)}</td>
            <td><button class="btn small" data-sell="${r.t}">Sell</button></td></tr>`).join("")}</tbody></table></div>`
          : '<p class="muted">No positions yet. Use the Trade box to buy something.</p>'}
        ${rows.length ? `<ul class="pf-cards">${rows.map((r) => `<li>
            <div class="pf-card-top"><span>${tickerCell(r.t, meta)}</span><span class="num"><b>${M(r.value)}</b></span></div>
            <div class="pf-card-mid">${F.delta(r.gainPct)} <span class="small muted num">${r.gain >= 0 ? "+" : "-"}${M(Math.abs(r.gain))}</span>
              <span class="status s-${r.status[0]}"><span class="icon" aria-hidden="true">${r.status[1]}</span>${r.status[2]}</span></div>
            <div class="small muted">${H(SH(r.h.shares))} shares at ${M(r.price)} · stop ${r.h.stop ? M(r.h.stop) : "—"} · target ${r.h.target ? M(r.h.target) : "—"}</div>
            <button class="btn small" data-sell="${r.t}">Sell ${F.esc(r.t)}</button></li>`).join("")}</ul>` : ""}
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
          ${txns.length ? `<div class="table-wrap" style="max-height:420px"><table class="pf-hist"><thead><tr><th>Date</th><th>Trade</th><th class="r">Amount</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>${txns.map((t) => `<tr title="${F.esc(t.note || "")}"><td class="num">${F.date(t.date)}</td>
              <td><span class="${t.side === "buy" ? "up" : "down"}">${t.side === "buy" ? "▲ Buy" : "▼ Sell"}</span> <b>${F.esc(t.ticker)}</b>
                <span class="muted small hist-sub"><span class="hist-date">${F.date(t.date)} · </span>${H(SH(t.shares))} shares at ${M(t.price)}</span>${t.note ? `<span class="muted small note-cell">${F.esc(t.note)}</span>` : ""}</td>
              <td class="r num">${M(t.shares * t.price)}</td>
              <td><button class="btn small" data-undo="${t.id}" title="Remove this trade">Undo</button></td></tr>`).join("")}</tbody></table></div>`
            : '<p class="muted">No trades yet.</p>'}
          <details class="backup" style="margin-top:14px"><summary>Back up or restore</summary>
            <p class="small muted">Portfolios live in this browser only. Copy a backup to keep them or move them to another browser.</p>
            <button class="btn small" id="bk-csv">Download trades (CSV)</button>
            <button class="btn small" id="bk-copy">Copy full backup</button>
            <div class="form" style="grid-template-columns:1fr;margin-top:10px"><label>Paste a backup to restore (replaces all portfolios)<textarea id="bk-text"></textarea></label></div>
            <button class="btn small" id="bk-restore" style="margin-top:8px">Restore</button> <span class="small" id="bk-msg"></span>
          </details>
        </div>
      </div>`;
    flash = "";

    const rerender = (msg) => { flash = msg || ""; window.portfolioPage(app, new URLSearchParams()); window.Alerts?.badge(); };
    const commit = (mutate, okMsg, later = false) => {
      const before = JSON.stringify(state);
      mutate();
      const chk = replay(active(state));
      if (chk.error) { state = JSON.parse(before); return later && chk.error ? `That would break a later trade. ${chk.error}` : chk.error; }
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
      const box = document.getElementById("pf-newname");
      box.focus(); box.select();
      const save = () => {
        let v = box.value.trim();
        if (!v) { box.setCustomValidity("Type a name first."); box.reportValidity(); return; }
        const names = new Set(state.portfolios.filter((x) => x.id !== p.id).map((x) => x.name));
        if (names.has(v)) { let n = 2; while (names.has(`${v} ${n}`)) n++; v = `${v} ${n}`; }
        commit(() => { active(state).name = v; }, v === box.value.trim() ? "Renamed." : `Renamed to "${F.esc(v)}" (another portfolio already has that name).`);
      };
      box.addEventListener("input", () => box.setCustomValidity(""));
      box.addEventListener("keydown", (k) => { if (k.key === "Enter") { k.preventDefault(); save(); } else if (k.key === "Escape") rerender(); });
      document.getElementById("pf-savename").addEventListener("click", save);
    });
    document.getElementById("pf-privacy")?.addEventListener("click", (e) => {
      const on = e.currentTarget.getAttribute("aria-pressed") !== "true";
      Prefs.setPrivacy(on); e.currentTarget.setAttribute("aria-pressed", on); e.currentTarget.textContent = on ? "Show amounts" : "Hide amounts";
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
    let previewRun = 0;
    const preview = async () => {
      sideSync();
      const run = ++previewRun;   // a slow price load must not overwrite a newer preview
      const box = $("t-preview"), btn = $("t-submit");
      btn.disabled = true; box.className = "preview"; quote = null;
      const stale = () => run !== previewRun || !box.isConnected;   // a newer preview started, or the page changed
      const fail = (msg) => { box.className = "preview error"; box.innerHTML = priv(F.esc(msg)); };
      const t = $("t-ticker").value.trim().toUpperCase();
      const side = $("t-side").value, mode = $("t-mode").value, amt = parseFloat($("t-amount").value), date = $("t-date").value;
      if (!t) { box.textContent = "Pick a ticker and an amount."; return; }
      if (!covered(t)) { box.className = "preview error"; box.textContent = `StockScope doesn't have prices for ${t} yet. Pick one from the dropdown (${tickers.length} stocks and funds).`; return; }
      if (date && date > asOf) return fail(`${F.date(date)} is after the latest close (${F.date(asOf)}). Pick that day or earlier.`);
      let h;
      try { h = await history(t); } catch { if (!stale()) fail(`Couldn't load prices for ${t}.`); return; }
      if (stale()) return;
      const c = closeOn(h, date || asOf);
      if (!c) { box.className = "preview error"; box.textContent = `No price for ${t} on or before ${date}. Prices start ${h.dates[0]}.`; return; }
      const sp = closeOn(await history("SPY"), c.date);
      if (stale()) return;
      const stNow = replay(p, c.date);
      const held = stNow.holdings[t]?.shares || 0;   // what you held on the trade date, not today
      let shares = mode === "usd" ? amt / c.price : mode === "shares" ? amt : held;
      if (mode !== "all" && !(amt > 0)) { box.innerHTML = `${t} closed at ${M(c.price)} on ${F.date(c.date)}. Enter an amount.`; return; }
      const cost = shares * c.price;
      if (side === "sell" && !held) return fail(`You didn't hold any ${t} on ${F.date(c.date)}.`);
      if (cost < 0.01) return fail("That's less than a cent. Enter a larger amount.");
      let stopPct = parseFloat($("t-stop").value);
      if ($("t-stop").value !== "" && !(stopPct >= 1 && stopPct <= 90)) return fail("Set the stop-loss between 1% and 90% below the price, or leave it blank for an automatic one.");
      if ($("t-target").value !== "" && !(parseFloat($("t-target").value) > 0)) return fail("Set the sell target above 0%, or leave it blank for none.");
      if (!(stopPct >= 1)) {
        stopPct = BENCH.includes(t) ? 10 : null;
        if (stopPct === null && !research.has(t)) stopPct = extra.get(t)?.kind === "fund" ? 10 : 15;
        if (stopPct === null) {   // the stock page's stop-loss idea, to the cent when buying at the latest close
          try {
            const sig = (await SS.load(`data/stocks/${t}.json`)).signals || {};
            stopPct = c.date === asOf && sig.stop_loss > 0 && sig.stop_loss < c.price ? (1 - sig.stop_loss / c.price) * 100 : (sig.stop_pct || 0.15) * 100;
          } catch { stopPct = 15; }
        }
        if (stale()) return;
      }
      const targetPct = parseFloat($("t-target").value);
      // adding to a position with the stop left blank keeps the stop you already set
      const keepStop = side === "buy" && $("t-stop").value === "" && stNow.holdings[t]?.stop ? stNow.holdings[t].stop : null;
      const keepTarget = side === "buy" && $("t-target").value === "" && stNow.holdings[t]?.target ? stNow.holdings[t].target : null;
      quote = { t, side, shares, price: c.price, date: c.date, spy: sp.price, stopPct, targetPct: targetPct > 0 ? targetPct : null, keepStop, later: c.date < asOf };
      const dateNote = c.date !== date ? ` (${F.date(date)} wasn't a trading day, so this uses the ${F.date(c.date)} close)` : "";
      if (side === "buy") {
        const stopTxt = keepStop ? `Stop-loss stays at ${M(keepStop)}` : `Stop-loss ${M(c.price * (1 - stopPct / 100))} (-${+stopPct.toFixed(1)}%)`;
        const tgtTxt = quote.targetPct ? ` · target ${M(c.price * (1 + quote.targetPct / 100))} (+${quote.targetPct}%)` : keepTarget ? ` · target stays at ${M(keepTarget)}` : "";
        box.innerHTML = `Buy <b>${H(SH(shares))}</b> shares of <b>${t}</b> at ${M(c.price)} = <b>${M(cost)}</b>${dateNote}.<br>
          ${stopTxt}${tgtTxt}. Cash on that day: ${M(stNow.cash)}.`;
        if (cost > stNow.cash + 0.005) { box.className = "preview error"; box.innerHTML += "<br><b>Not enough cash.</b>"; return; }
      } else {
        if (!held) return fail(`You didn't hold any ${t} on ${F.date(c.date)}.`);
        box.innerHTML = `Sell <b>${H(SH(shares))}</b> of your ${H(SH(held))} shares of <b>${t}</b> at ${M(c.price)} = <b>${M(cost)}</b>${dateNote}.`;
        if (shares > held + EPS) { box.className = "preview error"; box.innerHTML += "<br><b>That's more than you hold.</b>"; return; }
      }
      btn.disabled = false;
    };
    ["t-side", "t-mode", "t-ticker", "t-amount", "t-date", "t-stop", "t-target"].forEach((id) => {
      $(id).addEventListener("input", preview); $(id).addEventListener("change", preview);
    });
    $("trade").addEventListener("submit", (e) => { e.preventDefault(); if (!$("t-submit").disabled) $("t-submit").click(); });
    $("trade").addEventListener("keydown", async (e) => {   // Enter in any field places the trade once the preview is ready
      if (e.key !== "Enter" || e.target.tagName === "SELECT") return;
      e.preventDefault(); await preview();
      if (!$("t-submit").disabled) $("t-submit").click();
    });
    $("t-submit").addEventListener("click", () => {
      if (!quote) return;
      const q = quote;
      const err = commit(() => {
        const pf = active(state);
        pf.txns.push({ id: uid(), seq: pf.txns.length ? Math.max(...pf.txns.map((x) => x.seq)) + 1 : 0, date: q.date, ticker: q.t, side: q.side,
          shares: q.shares, price: q.price, spy_price: q.spy,
          stop: q.side === "buy" && !q.keepStop ? q.price * (1 - q.stopPct / 100) : null,
          target: q.side === "buy" && q.targetPct ? q.price * (1 + q.targetPct / 100) : null,
          note: $("t-note").value.trim() });
      }, `${q.side === "buy" ? "Bought" : "Sold"} ${SH(q.shares)} ${F.esc(q.t)} at ${F.money(q.price)} (${F.date(q.date)} close).`, q.later);
      if (err) { $("t-preview").className = "preview error"; $("t-preview").innerHTML = priv(F.esc(err)); }
    });
    app.querySelectorAll("[data-sell]").forEach((b) => b.addEventListener("click", () => {
      $("t-side").value = "sell"; $("t-ticker").value = b.dataset.sell; $("t-mode").value = "all"; $("t-date").value = asOf;
      preview(); $("trade-card").scrollIntoView({ behavior: "smooth", block: "center" });
    }));
    app.querySelectorAll("[data-undo]").forEach((b) => b.addEventListener("click", () => {
      const err = commit(() => { const pf = active(state); pf.txns = pf.txns.filter((x) => x.id !== b.dataset.undo); }, "Trade removed.");
      b.closest("tbody").querySelectorAll(".undo-err").forEach((x) => x.remove());
      if (err) { b.closest("tr").insertAdjacentHTML("afterend", `<tr class="undo-err"><td colspan="4" class="small down undo-msg">Can't remove it: later trades depend on it. ${priv(F.esc(err))}</td></tr>`); }
    }));
    if (wantBuy) {   // the router scrolls to the top once the page has drawn, then runs this instead
      preview();
      window.__afterRoute = () => { $("trade-card")?.scrollIntoView({ block: "start" }); $("t-amount")?.focus({ preventScroll: true }); };
    }

    // linked sheet
    const doSync = async (quiet) => {
      try { const msg = await syncLinked(state, p, asOf); rerender(msg); }
      catch (err) { if (!quiet || !document.querySelector(".notice")) rerender(`Couldn't refresh from the sheet: ${F.esc(err.message)}`); }
    };
    if (p.source) {
      $("pf-sync").addEventListener("click", (e) => { e.currentTarget.disabled = true; e.currentTarget.textContent = "Refreshing…"; doSync(false); });
      $("pf-unlink").addEventListener("click", () => commit(() => {
        const pf = active(state); delete pf.source; pf.txns.forEach((t) => { if (t.src === "sheet") t.src = "import"; });
      }, "Unlinked. The trades stay; the sheet is no longer read."));
      const key = `stockscope.synced.${p.id}`;
      try {
        if (!sessionStorage.getItem(key)) { sessionStorage.setItem(key, "1"); doSync(true); }
      } catch { /* storage blocked: refresh by hand */ }
    }

    // export + backup
    $("bk-csv").addEventListener("click", () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([Importer.toCSV(p.txns)], { type: "text/csv" }));
      a.download = `${p.name.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "") || "portfolio"}-trades.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    $("bk-copy").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(JSON.stringify(loadState())); $("bk-msg").textContent = "Copied."; }
      catch { $("bk-text").value = JSON.stringify(loadState()); $("bk-msg").textContent = "Couldn't reach the clipboard; the backup is in the box above. Copy it from there."; }
    });
    $("bk-restore").addEventListener("click", (e) => {
      const btn = e.currentTarget;
      try {
        let s;
        try { s = JSON.parse($("bk-text").value); } catch { throw new Error("that doesn't look like a StockScope backup. Paste the whole text you copied."); }
        // a full-site backup from Settings holds the portfolios too
        if (s && s.app === "StockScope" && s.kind === "settings-backup") {
          try { s = JSON.parse(s.data?.["stockscope.paper.v1"] || "null"); } catch { s = null; }
          if (!s) throw new Error("that backup has no paper portfolios in it.");
        }
        const bad = check(s); if (bad) throw new Error(bad);
        if (!btn.dataset.armed) {
          btn.dataset.armed = "1"; btn.textContent = `Replace all ${state.portfolios.length} portfolio${state.portfolios.length === 1 ? "" : "s"} with ${s.portfolios.length}?`;
          setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = "Restore"; } }, 5000);
          return;
        }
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
    ], { height: 420, label: "Portfolio value vs SPY", yFormat: (v) => (v >= 10000 ? F.compact(v) : F.money(v, 0)), tipFormat: (v) => F.money(v),
      refs: [{ value: p.start_cash, label: `Starting cash ${F.money(p.start_cash, 0)}` }] });
  };

  function createHtml(name) {
    return `<div class="grid cols-3 start-options">
      <div class="card"><h2>Start from scratch</h2>
        <p class="muted small">Pick a starting amount and place trades yourself.</p>
        <div class="form" style="grid-template-columns:1fr">
          <label>Name<input id="np-name" value="${F.esc(name)}"></label>
          <label>Starting cash ($)<input id="np-cash" type="number" min="100" max="1000000000" step="100" value="10000"></label>
        </div>
        <button class="btn primary" id="np-go" style="margin-top:12px">Create portfolio</button>
        <p class="small down" id="np-msg" role="alert"></p></div>
      <div class="card"><h2>Import your own</h2>
        <p class="muted small">Upload a CSV, paste cells from Google Sheets or Excel, or link a Google Sheet that stays in sync.
          A list of trades or just your current holdings both work.</p>
        <a class="btn primary" href="#/portfolio?import=new">Import a spreadsheet</a></div>
      <div class="card"><h2>Try a sample</h2>
        <p class="muted small">$10,000 across an S&amp;P 500 fund and six stocks, bought a year ago, to see how the page works.</p>
        <button class="btn" id="np-sample">Load the sample</button></div>
    </div>
    <p class="small muted">Have a backup from another browser? <a href="#/settings?s=backup">Restore it in Settings</a>; it takes either kind of backup.</p>`;
  }

  function bindCreate(app, state, keep, asOf) {
    const go = (p) => {
      const names = new Set([...keep, ...state.portfolios].map((x) => x.name));
      if (names.has(p.name)) { let n = 2; while (names.has(`${p.name} ${n}`)) n++; p.name = `${p.name} ${n}`; }
      const s = { active: p.id, portfolios: [...keep, ...state.portfolios, p] };
      saveState(s); flash = `Created "${F.esc(p.name)}".`; window.Alerts?.badge();
      if (location.hash !== "#/portfolio") location.hash = "#/portfolio";
      else window.portfolioPage(app, new URLSearchParams());
    };
    app.querySelector("#np-go").addEventListener("click", () => {
      const cash = parseFloat(app.querySelector("#np-cash").value);
      const msg = app.querySelector("#np-msg");
      if (!(cash >= 100) || cash > 1e9) { msg.textContent = cash > 1e9 ? "Keep starting cash at $1 billion or less." : "Starting cash needs to be at least $100."; app.querySelector("#np-cash").focus(); return; }
      go({ id: uid(), name: app.querySelector("#np-name").value.trim() || "My paper portfolio", start_cash: cash,
        created: new Date().toISOString().slice(0, 10), txns: [] });
    });
    app.querySelector("#np-sample").addEventListener("click", async (e) => {
      e.currentTarget.disabled = true; e.currentTarget.textContent = "Loading prices…";
      go(await loadSample(asOf));
    });
  }

  function showCreate(app, keep) {
    app.innerHTML = `<h1>New paper portfolio</h1>${createHtml(`Portfolio ${keep.length + 1}`)}
      <p style="margin-top:16px"><a href="#/portfolio" id="np-cancel">Cancel</a></p>`;
    SS.summary().then((sum) => bindCreate(app, { active: null, portfolios: [] }, keep, sum.as_of));
    app.querySelector("#np-cancel").addEventListener("click", (e) => {
      e.preventDefault();
      window.portfolioPage(app, new URLSearchParams());
    });
  }

  // ---------- import page ----------
  async function showImport(app, state, mode, meta, asOf) {
    await history("SPY");
    const target = mode === "add" ? active(state) : null;
    const firstDate = (hist.SPY?.dates || [])[0] || "";
    const cols = [["Ticker / Symbol", "Required. NVDA, BRK.B, $AAPL all work."],
      ["Shares / Quantity", "Number of shares. Or give an Amount instead."],
      ["Amount / Invested / Cost basis", "Dollars spent, if you didn't record shares."],
      ["Date", "Trade date (2025-01-06, 1/6/2025 or Jan 6, 2025). Blank uses the date you choose below."],
      ["Action / Side / Type", "Buy or Sell. Blank means buy. Other rows (dividends, transfers) are skipped."],
      ["Price / Avg cost", "Optional fill price per share. Blank uses that day's closing price."],
      ["Stop / Target", "Optional. A price (95) or a percent from the fill price (15%)."],
      ["Note / Reason", "Optional, up to 300 characters."]];
    app.innerHTML = `
      <p class="small"><a href="#/portfolio">← Paper portfolio</a></p>
      <h1>${target ? `Import into "${F.esc(target.name)}"` : "Import a portfolio"}</h1>
      <p class="muted" style="max-width:780px">Bring trades or holdings from your own spreadsheet. It's read in your browser and saved only on this device:
        StockScope has no server and no accounts, so it never sees your data. Prices come from StockScope's daily data for
        ${research.size + extra.size + BENCH.length} stocks and funds.</p>

      <div class="card">
        <div class="seg" id="im-src" role="tablist" aria-label="Where the data comes from">
          <button data-src="file" class="on" role="tab">Upload a file</button><button data-src="paste" role="tab">Paste cells</button><button data-src="link" role="tab">Google Sheets link</button>
        </div>
        <div class="im-pane" data-pane="file">
          <label class="drop" id="im-drop"><input type="file" id="im-file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values">
            <b>Choose a CSV file</b> or drop it here
            <span class="muted small">Google Sheets: File → Download → Comma-separated values. Excel: File → Save As → CSV.</span></label>
        </div>
        <div class="im-pane" data-pane="paste" hidden>
          <div class="form" style="grid-template-columns:1fr"><label>Select the cells in Google Sheets or Excel, including the header row, copy, and paste here
            <textarea id="im-text" rows="7" placeholder="Date	Ticker	Shares	Price"></textarea></label></div>
          <button class="btn" id="im-read" style="margin-top:8px">Read pasted cells</button>
        </div>
        <div class="im-pane" data-pane="link" hidden>
          <div class="form" style="grid-template-columns:2fr 1fr">
            <label>Google Sheets link<input id="im-url" type="url" placeholder="https://docs.google.com/spreadsheets/d/…"></label>
            <label>Tab name (optional)<input id="im-tab" placeholder="first tab"></label>
          </div>
          ${target ? "" : `<label class="check"><input type="checkbox" id="im-keep" checked> Keep it linked: re-read the sheet each time you open the portfolio</label>`}
          <button class="btn" id="im-fetch" style="margin-top:8px">Load sheet</button>
          <p class="muted small" style="margin-top:8px">Your browser reads the sheet directly from Google, so it has to be viewable without signing in:
            <b>Share → General access → Anyone with the link (Viewer)</b>, or <b>File → Share → Publish to web</b>.
            Anyone who has the link can then open it, so keep account numbers and personal details out of it.
            Prefer to keep it private? Download it as CSV and use <i>Upload a file</i>.</p>
        </div>

        <h3 style="margin-top:18px">Options</h3>
        <div class="form" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">
          ${target ? "" : `<label>Portfolio name<input id="im-name" value="My imported portfolio"></label>
          <label>Starting cash<select id="im-cashmode"><option value="auto">Just enough for the buys</option><option value="fixed">A fixed amount</option></select></label>
          <label id="im-cash-wrap" hidden>Amount ($)<input id="im-cash" type="number" min="1" step="100" value="10000"></label>`}
          <label>Date for rows without one<input id="im-date" type="date" value="${asOf}" max="${asOf}" min="${firstDate}"></label>
          <label>Fill price<select id="im-prices"><option value="sheet">Sheet's price, if given</option><option value="close">That day's close</option></select></label>
        </div>
        <div id="im-result" style="margin-top:16px"></div>
      </div>

      <details class="card" style="margin-top:16px" ${target ? "" : "open"}><summary><b>What the spreadsheet should look like</b></summary>
        <p class="small" style="margin-top:10px">One row per trade, or one row per holding. A header row is required; the column names below (and close variants) are recognized in any order.
          Title rows above the header and a "Total" row are fine. Holdings without dates are bought on the date you choose above, so for a fair comparison with the S&amp;P 500 include real purchase dates.</p>
        <div class="table-wrap"><table class="wrap"><thead><tr><th>Column</th><th>What goes in it</th></tr></thead>
          <tbody>${cols.map(([c, d]) => `<tr><td><b>${c}</b></td><td class="small">${d}</td></tr>`).join("")}</tbody></table></div>
        <p style="margin-top:10px"><a class="btn small" id="im-template" download="stockscope-template.csv" href="data:text/csv;charset=utf-8,${encodeURIComponent(Importer.TEMPLATE)}">Download a template (CSV)</a>
          <span class="muted small">Open it in Google Sheets (File → Import) or Excel, fill it in, then import it here.</span></p>
        <p class="muted small">Prices cover the ${research.size} researched stocks, ${extra.size} popular stocks and ETFs, and ${BENCH.join(", ")}, for about the last 5 years
          (from ${F.esc(firstDate || "late 2021")}). Rows for other tickers or older dates are listed as skipped.</p>
      </details>`;

    const $ = (id) => document.getElementById(id);
    let text = null, origin = null;           // last data read, and where it came from
    const panes = app.querySelectorAll(".im-pane");
    $("im-src").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      $("im-src").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
      panes.forEach((x) => { x.hidden = x.dataset.pane !== b.dataset.src; });
    });
    if ($("im-cashmode")) $("im-cashmode").addEventListener("change", () => { $("im-cash-wrap").hidden = $("im-cashmode").value !== "fixed"; show(); });
    ["im-cash", "im-date", "im-prices"].forEach((id) => $(id) && $(id).addEventListener("change", () => show()));

    const result = $("im-result");
    const fail = (msg) => { result.innerHTML = `<p class="preview error">${F.esc(msg)}</p>`; };
    const opts = () => ({ defaultDate: $("im-date").value || asOf, usePrices: $("im-prices").value === "sheet", asOf });

    async function show() {
      if (text === null) return;
      const read = Importer.readRows(text);
      if (read.error) return fail(read.error);
      result.innerHTML = '<p class="muted">Looking up prices…</p>';
      const existing = target ? target.txns : [];
      const built = await buildTrades(read.rows, { ...opts(), existing,
        startSeq: existing.reduce((m, t) => Math.max(m, t.seq + 1), 0), src: "import" });
      const skipped = [...read.issues, ...built.skipped].sort((a, b) => a.line - b.line);
      let cash, err = null, raiseTo = null;
      if (target) {
        cash = target.start_cash;
        err = replay({ ...target, txns: [...existing, ...built.txns] }).error;
        if (err) raiseTo = Math.max(target.start_cash, cashNeeded([...existing, ...built.txns]));
      } else {
        cash = $("im-cashmode").value === "auto" ? cashNeeded(built.txns) : parseFloat($("im-cash").value);
        if (!(cash > 0)) err = "Enter a starting cash amount.";
        else err = replay({ start_cash: cash, txns: built.txns }).error;
      }
      const buys = built.txns.filter((t) => t.side === "buy"), sells = built.txns.length - buys.length;
      const spent = buys.reduce((a, t) => a + t.shares * t.price, 0);
      result.innerHTML = `
        <p><b>${built.txns.length} trade${built.txns.length === 1 ? "" : "s"} ready</b> (${buys.length} buy${buys.length === 1 ? "" : "s"}${sells ? `, ${sells} sell${sells === 1 ? "" : "s"}` : ""}, ${M(spent)} bought)
          from ${F.esc(origin?.label || "your data")}, header on line ${read.headerLine}.
          ${skipped.length ? `<span class="down">${skipped.length} row${skipped.length === 1 ? "" : "s"} skipped.</span>` : ""}
          ${target ? "" : `Starting cash: <b>${M(cash)}</b>${$("im-cashmode").value === "auto" ? " (just enough)" : ""}.`}</p>
        ${err ? `<p class="preview error">${priv(F.esc(err))}${target ? ` "${F.esc(target.name)}" started with ${M(target.start_cash)}.` : " Choose \"Just enough for the buys\" or a larger amount."}</p>` : ""}
        ${built.txns.length ? `<div class="table-wrap im-rows" style="max-height:340px"><table><thead><tr><th>Date</th><th>Ticker</th><th>Type</th><th class="r">Shares</th><th class="r">Price</th><th class="r">Amount</th><th class="r">Stop</th><th class="r">Target</th></tr></thead>
          <tbody>${built.txns.map((t) => `<tr><td class="num">${F.date(t.date)}</td><td>${tickerCell(t.ticker, meta)}</td>
            <td><span class="${t.side === "buy" ? "up" : "down"}">${t.side === "buy" ? "▲ Buy" : "▼ Sell"}</span></td>
            <td class="r num">${H(SH(t.shares))}</td><td class="r num">${M(t.price)}</td><td class="r num">${M(t.shares * t.price)}</td>
            <td class="r num">${t.stop ? M(t.stop) : "—"}</td><td class="r num">${t.target ? M(t.target) : "—"}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${skipped.length ? `<details style="margin-top:10px" ${built.txns.length ? "" : "open"}><summary class="small">Skipped rows</summary><ul class="small">
          ${skipped.map((x) => `<li>Line ${x.line}${x.ticker ? ` (${F.esc(x.ticker)})` : ""}: ${F.esc(x.reason)}</li>`).join("")}</ul></details>` : ""}
        <button class="btn primary" id="im-go" style="margin-top:12px" ${err || !built.txns.length ? "disabled" : ""}>
          ${target ? `Add ${built.txns.length} trade${built.txns.length === 1 ? "" : "s"} to "${F.esc(target.name)}"` : "Create portfolio"}</button>
        ${target && err && built.txns.length ? `<button class="btn" id="im-raise" style="margin-top:12px">Raise starting cash to ${F.money(raiseTo)} and add them</button>` : ""}`;
      const add = (newCash) => {
        if (newCash) target.start_cash = newCash;
        target.txns.push(...built.txns);
        saveState(state);
        flash = `Added ${built.txns.length} trades from ${F.esc(origin.label)}${newCash ? `; starting cash is now ${F.money(newCash)}` : ""}.`;
        location.hash = "#/portfolio";
      };
      if ($("im-raise")) $("im-raise").addEventListener("click", () => add(raiseTo));
      $("im-go").addEventListener("click", () => {
        if (target) return add(null);
        const linked = origin.link && $("im-keep")?.checked;
        const p = { id: uid(), name: $("im-name").value.trim() || "My imported portfolio", start_cash: cash,
          created: asOf, txns: built.txns.map((t) => ({ ...t, src: linked ? "sheet" : "import" })) };
        if (linked) p.source = { kind: "link", url: origin.link.url, tab: origin.link.tab, cash: $("im-cashmode").value,
          usePrices: opts().usePrices, defaultDate: $("im-date").value, synced: new Date().toISOString(), skipped: skipped.length };
        state.portfolios.push(p); state.active = p.id; saveState(state);
        try { sessionStorage.setItem(`stockscope.synced.${p.id}`, "1"); } catch { /* fine */ }
        flash = `Created "${F.esc(p.name)}" with ${built.txns.length} trades.`;
        location.hash = "#/portfolio";
      });
    }

    const take = (t, o) => { text = t; origin = o; show(); };
    const readFile = (file) => {
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) return fail("That file is over 2 MB. Export just the trades or holdings tab.");
      const r = new FileReader();
      r.onload = () => take(String(r.result), { label: file.name });
      r.onerror = () => fail("Couldn't read that file.");
      r.readAsText(file);
    };
    $("im-file").addEventListener("change", (e) => readFile(e.target.files[0]));
    const drop = $("im-drop");
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); readFile(e.dataTransfer.files[0]); });
    $("im-read").addEventListener("click", () => take($("im-text").value, { label: "the pasted cells" }));
    $("im-fetch").addEventListener("click", async (e) => {
      const btn = e.currentTarget, url = $("im-url").value.trim(), tab = $("im-tab").value.trim();
      if (!url) { $("im-url").focus(); return; }
      btn.disabled = true; btn.textContent = "Loading…";
      try { take(await Importer.fetchSheet(url, tab), { label: "your Google Sheet", link: { url, tab } }); }
      catch (err) { fail(err.message); }
      finally { btn.disabled = false; btn.textContent = "Load sheet"; }
    });
  }

  // read-only helpers for the Alerts page
  /** Check portfolios from a backup before restoring them. Returns a reason it can't be used, or null. */
  function check(s) {
    if (!s || !Array.isArray(s.portfolios)) return "that doesn't look like a StockScope backup.";
    if (!s.portfolios.length) return "that backup has no portfolios in it, so there's nothing to restore.";
    for (const x of s.portfolios) {
      if (!x || typeof x !== "object" || !x.id || !(x.start_cash > 0) || !Array.isArray(x.txns)) return "that doesn't look like a StockScope backup: a portfolio is missing its id, starting cash or trades.";
      const bad = x.txns.find((t) => !t || !/^\d{4}-\d{2}-\d{2}$/.test(t.date) || typeof t.ticker !== "string" || !["buy", "sell"].includes(t.side) || !(t.shares > 0) || !(t.price > 0) || !(t.spy_price > 0));
      if (bad) return `a trade in "${String(x.name || "a portfolio")}" is incomplete (it needs a date, ticker, buy or sell, shares and prices).`;
      const e = replay(x).error;
      if (e) return `"${String(x.name || "a portfolio")}" doesn't add up: ${e}`;
    }
    return null;
  }
  window.Paper = { loadState, replay, check };
})();
