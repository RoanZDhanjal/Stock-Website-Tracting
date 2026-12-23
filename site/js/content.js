/* Static page content: Learn (condensed from "Stock Market Investing Guide for Beginners"),
   Method (how every number on the site is calculated) and About (disclaimer and privacy). */

/* Site settings for the public version.
   contact: an email address or https:// link where people can send questions and corrections ("" hides the line).
   goatcounter: your GoatCounter site code (the "mysite" in mysite.goatcounter.com) to count page views; "" turns counting off. */
window.SITE = { name: "StockScope", contact: "", goatcounter: "",
  // latest prices, written by .github/workflows/quotes.yml ("" to show closing prices only)
  quotes: "https://raw.githubusercontent.com/RoanZDhanjal/Stock-Website-Tracting/quotes/quotes.json" };
window.LEARN_HTML = `
<div class="prose">
  <h1>Learn: investing basics</h1>
  <p class="notice">Educational material, not personalized financial advice. Condensed from the
    <em>Stock Market Investing Guide for Beginners</em> (November 2026).</p>
  <div class="toc">
    ${["Before you invest", "Accounts", "What to invest in", "What to aim for", "Analyzing a stock", "Risk", "Taxes", "Mistakes", "Starter plan", "Glossary"]
      .map((t, i) => `<a class="pill" href="#/learn" onclick="document.getElementById('l${i}').scrollIntoView({behavior:'smooth'});return false;">${t}</a>`).join("")}
  </div>

  <h2>The short version</h2>
  <p>For a first-time investor, the most reliable approach is to put most of your money into low-cost index funds inside a
    tax-advantaged account such as a Roth IRA, add to it on a fixed schedule, and keep individual stock picks to a small slice you
    can afford to see drop by half. Even professional fund managers rarely beat a plain S&amp;P 500 index fund over long periods.
    That's why every stock on this site is compared with SPY.</p>

  <h2 id="l0">Before you invest</h2>
  <ul>
    <li><b>Emergency fund first.</b> Three to six months of essential expenses in a high-yield savings account.</li>
    <li><b>Pay off high-interest debt.</b> Credit card interest (often 20%+) costs more than stocks are likely to return.</li>
    <li><b>Five-year rule.</b> Only invest money you won't need for at least five years. Stocks can fall 30%+ in a year.</li>
    <li><b>Pick a monthly amount</b> you can sustain, even $50 to $100. Consistency beats the size of the first deposit.</li>
  </ul>

  <h2 id="l1">Accounts to open</h2>
  <table><thead><tr><th>Account</th><th>Tax treatment</th><th>Best for</th></tr></thead><tbody>
    <tr><td>Roth IRA</td><td>After-tax money in; growth and qualified retirement withdrawals tax-free</td><td>Students and early-career workers. 2026 limit $7,500 (under 50), capped at your earned income.</td></tr>
    <tr><td>Traditional IRA</td><td>Contributions may be deductible; withdrawals taxed</td><td>People in a higher bracket now than in retirement</td></tr>
    <tr><td>401(k)</td><td>Pre-tax or Roth; 2026 limit $24,500</td><td>Anyone with an employer match. Always get the full match.</td></tr>
    <tr><td>Taxable brokerage</td><td>No special benefits; gains taxed when you sell</td><td>Money you may want before retirement</td></tr>
  </tbody></table>

  <h2 id="l2">What to invest in</h2>
  <ul>
    <li><b>Index funds and ETFs:</b> hundreds of companies in one purchase. Look for an expense ratio under 0.10%.</li>
    <li><b>Individual stocks:</b> higher potential reward and risk. One company can lose most of its value while the market rises.</li>
    <li><b>Sector ETFs:</b> bet on an industry (semiconductors, energy) without betting on one company.</li>
    <li><b>Avoid as a beginner:</b> options, margin, leveraged ETFs, penny stocks, and anything sold on social media as a sure thing.</li>
  </ul>

  <h2 id="l3">What to aim for</h2>
  <ul>
    <li><b>Realistic returns:</b> the S&amp;P 500 has averaged roughly 10% a year before inflation, with big swings year to year.</li>
    <li><b>Core and satellite:</b> 80-90% in broad index funds, 10-20% in stocks or sector funds you research.</li>
    <li><b>Position size:</b> keep any one stock under about 5% of your portfolio.</li>
    <li><b>Diversify:</b> many of the fastest growers on this list depend on AI spending, so owning several is less diversified than it looks.
      Use the <a href="#/market">heat map on the Market page</a> to see how sectors move together.</li>
    <li><b>Time in the market:</b> $200 a month at 8% grows to about $700,000 over 40 years, of which only $96,000 is your own money.</li>
  </ul>

  <h2 id="l4">How to analyze a stock</h2>
  <h3>Start with the business</h3>
  <ul>
    <li>What does it sell, and who pays? Why would customers choose it over competitors (its "moat": patents, network effects, switching costs, low cost)?</li>
    <li>Is the industry growing, shrinking or cyclical? Memory chips, oil and gas, chemicals and homebuilding have booms followed by sharp profit drops.</li>
  </ul>
  <h3>Key financial measures (all shown on each stock page)</h3>
  <table><thead><tr><th>Measure</th><th>What it tells you</th><th>Look for</th></tr></thead><tbody>
    <tr><td>Revenue growth</td><td>How fast sales are rising</td><td>Consistent growth vs peers</td></tr>
    <tr><td>Operating / profit margin</td><td>How much of each sales dollar becomes profit</td><td>Stable or rising, above competitors</td></tr>
    <tr><td>Free cash flow</td><td>Cash left after running and investing in the business</td><td>Positive and growing</td></tr>
    <tr><td>P/E and forward P/E</td><td>Price paid per dollar of profit (now / next year)</td><td>Compare with history and peers; S&amp;P 500 is often 15-25×</td></tr>
    <tr><td>PEG</td><td>P/E divided by expected growth</td><td>Around 1 or below can mean growth is reasonably priced</td></tr>
    <tr><td>Price / sales</td><td>Price relative to revenue</td><td>Useful for young companies with little profit</td></tr>
    <tr><td>Debt / equity</td><td>Reliance on borrowing</td><td>Lower is safer, especially in cyclical industries</td></tr>
    <tr><td>Return on equity</td><td>Profit from shareholders' money</td><td>Consistently above ~15%</td></tr>
  </tbody></table>
  <h3>Valuation: growth is only half the question</h3>
  <p>A fast grower can still be a poor investment if the price already assumes more growth than it delivers. In November 2026 Micron traded around
    6× forward earnings despite revenue expected to roughly double, because analysts expect memory profits to peak in 2027 and fall sharply by 2029.
    AMD traded around 45× forward earnings, so investors were already paying for years of strong growth. A low P/E can signal a coming downturn;
    a high P/E leaves little room for disappointment.</p>
  <h3>Technical analysis</h3>
  <p>Moving averages, support/resistance and RSI study price rather than the business. Long-term investors can use them to avoid buying right after
    a spike, but they shouldn't replace understanding the company. Each stock page backtests three simple timing rules so you can see whether they actually helped.</p>
  <h3>Reading analyst forecasts</h3>
  <ul>
    <li>A price target is one analyst's guess at the price in ~12 months; consensus is the average. They're often wrong at turning points.</li>
    <li>Analysts rate more stocks "buy" than "sell". The direction of estimate revisions often matters more than the number.</li>
  </ul>

  <h2 id="l5">Managing risk</h2>
  <ul>
    <li><b>Expect volatility.</b> Nvidia fell about 29% in the month to late November 2026 despite revenue growth near 90%.</li>
    <li><b>Write down why you bought.</b> Sell if that reason stops being true, not just because the price dropped.</li>
    <li><b>Rebalance once a year</b> and ignore daily noise.</li>
  </ul>

  <h2 id="l6">Taxes</h2>
  <ul>
    <li><b>Short-term gains</b> (held ≤ 1 year) are taxed as ordinary income; <b>long-term gains</b> get lower rates (0% for many lower-income filers).</li>
    <li><b>Wash sale rule:</b> sell at a loss and rebuy within 30 days, and you can't claim the loss that year.</li>
    <li>Inside a <b>Roth IRA</b> none of this applies.</li>
  </ul>

  <h2 id="l7">Common mistakes</h2>
  <ul>
    <li>Selling during drops and waiting for the bottom</li><li>Buying because it already went up a lot (FOMO)</li>
    <li>Too much in one stock or industry</li><li>Trading often</li><li>Following social media tips without research</li>
    <li>Ignoring fund fees</li><li>Panic-selling in a bear market</li>
  </ul>

  <h2 id="l8">Starter plan</h2>
  <ol>
    <li>Build an emergency fund in a high-yield savings account.</li>
    <li>Open a Roth IRA at a low-cost broker (if you have earned income).</li>
    <li>Set up an automatic monthly contribution.</li>
    <li>Buy a broad index fund (S&amp;P 500 or total US market) as your core.</li>
    <li>Pick 1-3 companies to research with the checklist on each stock page, and follow them through a few earnings reports before buying.</li>
    <li>Keep individual stocks to 10-20% once your core is established.</li>
    <li>Review and rebalance once or twice a year.</li>
  </ol>

  <h2 id="l9">Glossary</h2>
  <p>Plain-English meanings of the terms used on this site. On any stock page, tap a dotted word or a <b>?</b> to see the same explanation in place.</p>
  ${window.Glossary.listHtml()}
</div>`;

window.METHOD_HTML = `
<div class="prose">
  <h1>Method: how every number is made</h1>
  <p class="notice">StockScope is an educational tool, not financial advice. Everything here describes the past or summarizes other people's forecasts.
    Nothing predicts future returns.</p>

  <h2>Where the data comes from</h2>
  <ul>
    <li><b>The stock list</b> is StockScope's 2026-2027 high-growth research list (a Google Sheet the build reads each day): about 90 companies in a dozen categories, each with a growth driver,
      a forecast, the main risk and the source (TIKR, Zacks, Morningstar, Motley Fool, U.S. News, Simply Wall St and others).</li>
    <li><b>Prices and fundamentals</b> come from Yahoo Finance through the free <code>yfinance</code> library. Prices update about every 15 to 45 minutes while the market is open, and pages say what time they are from.
      Everything calculated from them (grades, risk, timing signals, alerts) uses closing prices and updates once, each weekday evening.</li>
    <li><b>Fund holdings</b> come from SEC EDGAR 13F filings for 13 well-known funds.</li>
    <li><b>Paper portfolios</b> can also use about 175 popular stocks and ETFs (price history only, no ratings), listed in <code>data/extra_tickers.csv</code>.</li>
  </ul>

  <h2>Quant rating (1 to 5) and factor grades (A+ to F)</h2>
  <p>Inspired by Seeking Alpha's quant ratings and Simply Wall St's snowflake, but fully open. Like Seeking Alpha, each stock is graded
    <em>against the other stocks in its sector on the list</em> (sectors as Yahoo Finance and the S&amp;P 500 classify them), so a bank's margins are compared with other banks,
    not with chipmakers. For each metric we take its percentile rank among those peers (100 = best), average the ranks inside each factor, and convert to a letter
    (A+ is the 92nd percentile or above, F is below the 10th). A sector needs at least 8 stocks reporting a metric to be graded against itself;
    otherwise that metric is ranked against the whole list. Each stock page says which comparison was used.</p>
  <table><thead><tr><th>Factor</th><th>Metrics (better is…)</th><th>Weight</th></tr></thead><tbody>
    <tr><td>Value</td><td>Forward P/E (lower), price/sales (lower), PEG (lower), analyst target upside (higher). Negative ratios from losses are ignored. Analysts' targets and forecast changes count only when 3 or more analysts follow the stock, and a company with neither expected profits nor sales gets no value grade.</td><td>15%</td></tr>
    <tr><td>Growth</td><td>Revenue growth, earnings growth (latest quarter vs a year ago), projected growth from the research list (all higher)</td><td>20%</td></tr>
    <tr><td>Profitability</td><td>Gross, operating and net margin, return on equity, free-cash-flow margin (all higher)</td><td>20%</td></tr>
    <tr><td>Momentum</td><td>3-, 6- and 12-month price change, distance above the 200-day average (all higher)</td><td>15%</td></tr>
    <tr><td>Revisions</td><td>How analysts' earnings-per-share estimate for next fiscal year changed over 30 and 90 days, and analysts raising minus cutting over 30 days, as a share of all changes (all higher).
      Professional quant models weight this heavily: stocks tend to follow the direction of estimate changes.</td><td>15%</td></tr>
    <tr><td>Safety</td><td>Risk score (lower), debt/equity (lower), share of the float sold short (lower)</td><td>15%</td></tr>
  </tbody></table>
  <p>The quant score is the weighted average percentile mapped onto 1-5: <b>4.5+</b> top rated, <b>3.5+</b> above average, <b>2.5+</b> average, <b>1.5+</b> below average.
    A stock needs at least three graded factors to get a score. Because grades are relative, a "C" here can still be a fine company. It just looks
    less attractive than its peers on a list of strong growth stocks. The rank ("12 of 91") orders every stock on the list by quant score.</p>

  <h2>Risk score (1 to 10)</h2>
  <p>From the <code>stock_risk</code> checker. Eight factors, each turned into 0-10 risk points and weighted:
    volatility (25%), worst drop over 5 years (20%), beta vs the S&amp;P 500 (15%), Sharpe ratio (15%), debt/equity (10%), P/E (5%), profit margin (5%)
    and revenue growth (5%). Missing data is skipped. A very volatile or crash-prone stock can't average its way down: the score is at least the worse of the
    volatility and drawdown points minus 2.5.</p>
  <p><b>Low</b> is 3.5 or under, <b>Medium</b> 3.6 to 6, <b>High</b> above 6. "Fits" compares the score with those limits for low-, medium- and high-risk investors.</p>

  <h2>Timing signal</h2>
  <ul>
    <li><b>Trend:</b> UP when price and the 50-day average are above the 200-day average; DOWN when both are below; otherwise MIXED.</li>
    <li><b>Signal:</b> DOWN trend → <em>Avoid / reduce</em>. MIXED and below both averages → <em>Wait, breaking down</em>. Other MIXED → <em>Wait</em>.
      UP with RSI ≥ 75 → <em>Hold, don't chase</em>. UP with RSI ≤ 40 → <em>Buy the dip</em>. Otherwise → <em>Buy / hold</em>.</li>
    <li><b>Stop-loss idea:</b> about two monthly standard deviations below the price, clamped to 8-35%, so volatile stocks get wider stops.</li>
  </ul>

  <h2>Alerts</h2>
  <p>The timing signal depends only on past prices, so each daily build recomputes it for each of the last 30 closes (using only the prices up to that day) and compares consecutive days.
    Nothing is stored between runs. An alert is raised when:</p>
  <ul>
    <li>the signal differs from the previous close;</li>
    <li>the 50-day average crosses the 200-day average (golden / death cross), or the price closes on the other side of its 200-day average;</li>
    <li>the 14-day RSI crosses above 70 or below 30;</li>
    <li>the stock closes 5% or more up or down in one day, or makes a new 52-week closing high;</li>
    <li>an insider reports an open-market purchase;</li>
    <li>the average analyst earnings-per-share estimate for next fiscal year is down 2% or more from a week earlier ("serious"; 5% or more is "critical"),
      or up 2% or more (shown as good news). The average can also move when an analyst stops covering the stock, so the alert shows how many analysts actually revised down or up.
      Yahoo only reports today's estimate and what it was 7, 30, 60 and 90 days ago, so this one can't be rebuilt from history.
      Each build checks it once and carries earlier estimate alerts over from the published site for 30 days. After a cut or raise alert,
      the stock gets no new one in the same direction for 6 days, so one change isn't repeated all week.</li>
  </ul>
  <p>The Alerts page shows the last 20 trading days. "For you" alerts are worked out in your browser: a holding in any of your paper portfolios at or below its stop or at or above its target,
    earnings within 7 days for stocks you star or hold, and the latest signal change and estimate cut or raise for each of them in the last 5 trading days.
    Signals near a moving average can flip back and forth for a few days; that is a reason to wait for confirmation, not to trade on every change.</p>

  <h2>The summary at the top of each stock page</h2>
  <p>A few sentences written by a fixed rule from numbers shown further down the page, so two stocks with the same grades get the same words:</p>
  <ul>
    <li><b>Strengths</b> are factor grades in the A range, strongest first (up to three). <b>Weaknesses</b> are grades of D or F, weakest first (up to two).</li>
    <li>The second sentence gives the risk level and score, the price trend and the timing signal.</li>
    <li>An earnings date is mentioned only if it's within the next 14 days.</li>
  </ul>
  <p>It describes the stock; it doesn't tell anyone to buy or sell.</p>

  <h2>Backtest</h2>
  <p>Over the last ~10 years each rule decides, at each close, whether to own the stock the next day (no look-ahead). Cash earns 0%, and there are no trading costs or taxes, which
    flatters the strategies that trade often. Compare: buy &amp; hold, own only above the 200-day average, own only while the 50-day is above the 200-day
    ("golden cross"), and RSI dip-buying in an uptrend. Usually timing doesn't beat holding on return, but trend filters often cut the worst drops.</p>

  <h2>Superinvestors</h2>
  <p>Each fund's two latest 13F filings are compared: positions that are new, sold out, or changed by 10%+ in share count. Options are excluded.
    Issuer names are matched to tickers on our list by name, which is approximate. A fund with no 13F in 200 days is marked stale.</p>

  <h2>Compared with the big sites</h2>
  <table><thead><tr><th>Site</th><th>Their signature feature</th><th>Our version</th></tr></thead><tbody>
    <tr><td>Motley Fool</td><td>Monthly picks scored against the S&amp;P 500</td><td>Benchmarks on every page; thesis and main risk for each stock</td></tr>
    <tr><td>Seeking Alpha</td><td>Quant rating from factor grades</td><td>Quant score + six open-formula factor grades</td></tr>
    <tr><td>Zacks</td><td>Zacks Rank 1-5</td><td>One headline score with its formula shown</td></tr>
    <tr><td>Morningstar</td><td>Fair value, moat, star rating</td><td>Analyst target range; moat questions in the checklist</td></tr>
    <tr><td>Simply Wall St</td><td>Snowflake chart</td><td>Factor radar on each stock</td></tr>
    <tr><td>Finviz</td><td>Screener and heat map</td><td>Screener and category heat map</td></tr>
    <tr><td>TipRanks</td><td>Insiders and hedge-fund activity</td><td>Insider trades and 13F holders on each stock</td></tr>
    <tr><td>Dataroma</td><td>Superinvestor portfolios</td><td>Superinvestors page</td></tr>
  </tbody></table>
  <p>What none of them lead with, and we do: <b>risk first</b> (how bad could this get?) and <b>backtests in public</b> (did the signal actually help?).</p>
</div>`;

window.ABOUT_HTML = () => `
<div class="prose">
  <h1>About, disclaimer and privacy</h1>
  <p>${SITE.name} is a free, open research site for learning how stocks are analyzed. It grades a researched list of growth stocks,
    shows risk and timing signals with their backtests, tracks what well-known funds report owning, and lets you practice with a paper portfolio.
    Every formula is on the <a href="#/method">Method</a> page.</p>

  <h2 id="disclaimer">Not investment advice</h2>
  <ul>
    <li>Everything on this site is general information for education. It is not a recommendation to buy, sell or hold any security,
      and it does not take your goals, finances or risk tolerance into account.</li>
    <li>${SITE.name} is not a registered investment adviser, broker-dealer or financial planner.</li>
    <li>Ratings, signals, alerts and backtests describe the past. Past performance does not guarantee future results, and you can lose money investing.</li>
    <li>Data can be delayed, incomplete or wrong. Check anything important with the company's filings or your broker before acting on it.</li>
    <li>Consider talking to a licensed professional before making investment decisions.</li>
  </ul>

  <h2 id="privacy">Privacy</h2>
  <ul>
    ${SITE.goatcounter ? `<li><b>No accounts, cookies or ads.</b> The site is a set of static files; there is no ${SITE.name} server that receives your data.</li>
    <li><b>Page-view counts.</b> To see which pages are useful, the site counts visits with <a href="https://www.goatcounter.com/help/privacy" target="_blank" rel="noopener">GoatCounter</a>,
      which uses no cookies and doesn't store IP addresses. Each count records the page (for example <code>/stock/NVDA</code>, without your filters or portfolio),
      the site you came from, your browser, screen width and country. Nothing you type, import or save is sent.
      Visits aren't counted if your browser sends Do Not Track or Global Privacy Control.
      <span id="count-pref"></span></li>`
      : `<li><b>No accounts, cookies, ads or analytics.</b> The site is a set of static files; there is no ${SITE.name} server that receives your data.</li>`}
    <li><b>Your watchlist, paper portfolios and settings are saved in your browser</b> (local storage) on this device only. Clearing your browser data deletes them;
      use <i>Download a backup</i> in <a href="#/settings?s=backup">Settings</a> to keep a copy of everything, portfolios included.</li>
    <li><b>Imported files and pasted cells</b> are read inside your browser and never uploaded.</li>
    <li><b>Linked Google Sheets</b> are fetched by your browser directly from Google, so Google sees that request under its own privacy policy.
      A sheet has to be shared as "anyone with the link" for this to work, which means anyone who has the link can view it: don't put account numbers or personal details in it.</li>
    ${SITE.quotes ? `<li><b>Daytime prices</b> are fetched by your browser from GitHub, which also hosts this site. The request is the same for everyone: it doesn't say which stocks you look at.</li>` : ""}
    <li>The web host (for example GitHub Pages) may keep standard server logs such as IP addresses, under its own privacy policy.</li>
  </ul>

  <h2 id="data">Data sources</h2>
  <ul>
    <li>Prices and company data: Yahoo Finance, collected with the open-source <code>yfinance</code> library, and delayed. ${SITE.name} is not affiliated with or endorsed by Yahoo.</li>
    <li>Fund holdings and insider filings: U.S. SEC EDGAR (public filings).</li>
    <li>Research notes for each stock cite their original source on the stock page.</li>
    <li>Company names and tickers are trademarks of their owners and are used only to identify the companies. No affiliation is implied.</li>
  </ul>

  <h2 id="credits">Software</h2>
  <p>Stock page price charts use TradingView Lightweight Charts&trade;, Copyright (c) 2025 TradingView, Inc.,
    <a href="https://www.tradingview.com/" target="_blank" rel="noopener">https://www.tradingview.com/</a>, under the
    Apache License 2.0 (a copy is in <code>vendor/lightweight-charts/</code>). ${SITE.name} is not affiliated with TradingView.</p>

  <h2 id="terms">Use of this site</h2>
  <p>The site and its data are provided "as is", without warranties of any kind. You are responsible for your own investment decisions, and
    ${SITE.name} and its authors are not liable for losses from using it.</p>
  ${SITE.contact ? `<h2 id="contact">Contact</h2><p>Questions or corrections: <a href="${SITE.contact.includes("@") && !SITE.contact.startsWith("http") ? `mailto:${SITE.contact}` : SITE.contact}" rel="noopener">${SITE.contact.replace(/^mailto:/, "")}</a></p>` : ""}
</div>`;
