/* Plain-language glossary, the tap-to-explain terms that use it, and the glossary list on the Learn page.
   F.term(key, label) makes a word explainable (dotted underline); F.tip(key) adds a small "?" button after a heading.
   Both are buttons: tap, click or press Enter to open the definition, Escape or tap elsewhere to close it. */
(function () {
  const G = {
    risk: ["Risk score (1-10)", "How bumpy and fragile a stock has been, from 1 (calm) to 10 (wild). It combines how much the price swings, its worst drops, debt and profitability. It describes the past, not the future."],
    quant: ["Quant score (1-5)", "One number that sums up the six factor grades. 5 means near the top of this list, 1 near the bottom. It ranks stocks against each other; it doesn't predict the price."],
    grades: ["Factor grades (A-F)", "Each grade compares the stock with others in its sector on one theme, such as value or growth. A is better than most peers, F is worse."],
    value: ["Value grade", "Whether the stock is cheap or expensive for the profits, sales and cash it produces, compared with its peers."],
    growth: ["Growth grade", "How fast revenue and earnings are growing, now and in analysts' forecasts, compared with its peers."],
    profitability: ["Profitability grade", "How much of each sales dollar the company keeps as profit, and how well it uses shareholders' money."],
    momentum: ["Momentum grade", "How the share price has done over the past 3 to 12 months compared with its peers. Winners have tended to keep winning for a while."],
    revisions: ["Revisions grade", "Whether analysts have been raising or cutting their profit forecasts in the last 1 to 3 months. Stocks tend to follow the direction of those changes."],
    safety: ["Safety grade", "Lower price swings, smaller drops, less debt and fewer short sellers earn a higher safety grade."],
    signal: ["Timing signal", "A rule based on the price trend and RSI that says buy, wait or avoid. Each stock page tests the rule on 10 years of prices. Often, simply holding did better."],
    trend: ["Trend", "Up when the price is above both its 50-day and 200-day averages, down when it's below both, mixed otherwise."],
    rsi: ["RSI (Relative Strength Index)", "A 0-100 gauge of recent momentum. Above 70 is called \"overbought\" (it rose fast), below 30 \"oversold\" (it fell fast)."],
    sma: ["50-day and 200-day averages", "The average closing price over the last 50 or 200 trading days. A price above its 200-day average is a common sign of an uptrend."],
    golden: ["Golden cross / death cross", "A golden cross is when the 50-day average rises above the 200-day average, a sign the trend turned up. A death cross is the opposite."],
    candles: ["Candlestick chart", "Each candle shows one day (or week): the thick body runs from the opening to the closing price, the thin wicks reach the high and low. Green means it closed higher than it opened, red lower. Bars at the bottom show how many shares traded."],
    stop: ["Stop-loss", "A price at which you plan to sell to limit a loss. Here it's sized to how much the stock normally swings, so ordinary wobbles don't trigger it."],
    volatility: ["Volatility", "How much the price typically swings, as a yearly figure. 50%/yr is a much bumpier ride than 20%/yr."],
    drawdown: ["Worst drop (max drawdown)", "The biggest fall from a high to a later low over the period. A -60% drop means $10,000 became $4,000 before recovering."],
    beta: ["Beta", "How much the stock tends to move when the S&P 500 moves 1%. A beta of 2 means about 2% moves; below 1 means calmer than the market."],
    sharpe: ["Sharpe ratio", "Return above cash for each unit of price swings. Higher is better; above 1 is good."],
    pe: ["P/E ratio", "Share price divided by a year of profit per share. A P/E of 30 means paying $30 for each $1 of yearly profit. Forward P/E uses next year's expected profit."],
    peg: ["PEG ratio", "P/E divided by the expected yearly growth rate. Around 1 suggests the price is in line with growth; well above 1 suggests you're paying up."],
    ps: ["Price / sales", "Market value divided by a year of revenue. Useful for companies that aren't profitable yet."],
    ev: ["EV / EBITDA", "The whole company's value, debt included, divided by its operating profit before interest, taxes and depreciation. Handy for comparing companies with different amounts of debt."],
    margin: ["Margins", "Gross margin is what's left of each sales dollar after making the product; operating margin after running the business; profit margin after everything, taxes included."],
    roe: ["Return on equity", "Yearly profit as a percent of the money shareholders have in the company. Above 15% is strong."],
    fcf: ["Free cash flow", "Cash left over after paying to run and invest in the business. It's what can fund dividends, buybacks or paying down debt."],
    debt: ["Debt / equity", "Borrowing compared with the shareholders' stake. Higher means more debt to repay, which hurts more when business slows."],
    current: ["Current ratio", "Short-term assets divided by bills due within a year. Below 1 can mean cash is tight."],
    cap: ["Market cap", "Share price times the number of shares: what the market says the whole company is worth. Mega cap is over $200B; small cap under $2B."],
    eps: ["EPS estimate", "The average analyst forecast of profit per share for a year. A negative number is a forecast loss."],
    target: ["Analyst price target", "Where analysts expect the price to be in about 12 months. The average is shown with the lowest and highest targets."],
    short: ["Short interest", "The share of tradeable stock that investors have borrowed and sold, betting the price will fall. High short interest adds risk both ways."],
    cover: ["Days to cover", "Shares sold short divided by average daily trading. How many normal trading days it would take short sellers to buy back."],
    insider: ["Insider trades", "Buys and sales by a company's executives and directors, reported to the SEC within two business days. Buying with their own money is the stronger signal."],
    congress: ["Congress trades", "Members of Congress must report trades over $1,000 within 45 days, as a dollar range. Many are made by a spouse or a family trust, and they're public weeks after the fact."],
    f13: ["13F filing", "A quarterly SEC report listing a large fund's US stock holdings. Filed up to 45 days after the quarter ends, so it shows what they held, not what they hold today."],
    backtest: ["Backtest", "Replaying a rule on past prices to see how it would have done. A rule that worked before can still fail in the future."],
    paper: ["Paper trading", "Practising with pretend money at real prices, so you can learn without risking savings."],
    ytd: ["YTD", "Year to date: the change since the last close of the previous year."],
    bear: ["Bear market / correction", "A bear market is a drop of 20% or more from a recent high; a correction is a 10-20% drop."],
    expense: ["Expense ratio", "A fund's yearly fee as a percent of your investment. 0.03% on $10,000 is $3 a year."],
    limit: ["Limit order", "An order to buy or sell only at a set price or better, so you don't pay more than you meant to."],
  };

  const label = (k) => (G[k] ? G[k][0] : k);

  /** A word that explains itself when tapped. */
  function term(key, text) {
    if (!G[key]) return text ?? key;
    return `<button type="button" class="term" data-term="${key}" aria-expanded="false">${text ?? label(key)}</button>`;
  }
  /** A small "?" button placed after a heading or column name. */
  function tip(key, about) {
    if (!G[key]) return "";
    return `<button type="button" class="tip" data-term="${key}" aria-expanded="false" aria-label="What is ${(about || label(key)).replace(/"/g, "&quot;")}?">?</button>`;
  }

  /** The glossary list for the Learn page, A to Z. */
  function listHtml() {
    return `<dl class="glossary">${Object.entries(G).sort((a, b) => a[1][0].localeCompare(b[1][0]))
      .map(([k, [t, d]]) => `<div id="g-${k}"><dt>${t}</dt><dd>${d}</dd></div>`).join("")}</dl>`;
  }

  // ---------- the popover (one at a time, placed right after its button so Tab reaches its link next) ----------
  let open = null;   // { btn, pop }
  function close(focusBack) {
    if (!open) return;
    open.btn.setAttribute("aria-expanded", "false");
    open.pop.remove();
    if (focusBack) open.btn.focus();
    open = null;
  }
  function place() {
    if (!open) return;
    const r = open.btn.getBoundingClientRect(), p = open.pop, w = Math.min(320, innerWidth - 24);
    p.style.width = w + "px";
    p.style.left = Math.max(12, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 12)) + "px";
    const below = r.bottom + 8, h = p.offsetHeight;
    p.style.top = (below + h > innerHeight - 8 && r.top - h - 8 > 0 ? r.top - h - 8 : below) + "px";
  }
  function show(btn) {
    const key = btn.dataset.term, [t, d] = G[key];
    close(false);
    const pop = document.createElement("span");
    pop.className = "term-pop";
    pop.id = "term-pop";
    pop.setAttribute("role", "note");
    pop.innerHTML = `<b>${t}</b><span>${d}</span><a href="#/learn?g=${key}">See the full glossary</a>`;
    btn.after(pop);
    btn.setAttribute("aria-expanded", "true");
    btn.setAttribute("aria-controls", "term-pop");
    open = { btn, pop };
    place();
  }
  if (typeof document !== "undefined") {
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-term]");
    if (btn) {
      e.preventDefault(); e.stopPropagation();   // a "?" inside a sortable column header shouldn't also sort
      return open && open.btn === btn ? close(false) : show(btn);
    }
    if (open && !e.target.closest(".term-pop")) close(false);
    if (open && e.target.closest(".term-pop a")) close(false);
  }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) close(true); });
  addEventListener("scroll", place, { passive: true, capture: true });
  addEventListener("resize", place);
  addEventListener("hashchange", () => close(false));
  }

  const API = { G, term, tip, listHtml, label };
  if (typeof window !== "undefined") { window.Glossary = API; if (window.F) Object.assign(window.F, { term, tip }); }
  if (typeof module !== "undefined") module.exports = API;
})();
