# What popular stock-advice sites do, and what we borrow

A quick survey of the big stock research/advice sites, what each is best known for, and
which idea StockScope copies. Features are described from public product pages; pricing
and details change, so treat this as a snapshot.

| Site | Known for | What we borrow |
| --- | --- | --- |
| **Motley Fool (Stock Advisor)** | Two new picks a month, a long-term "buy and hold" philosophy, a scorecard comparing every pick to the S&P 500 | Every page compares against **SPY**; a plain-English "why it's on the list" thesis and "main risk" for each stock |
| **Seeking Alpha (Quant Ratings)** | A quant rating from Strong Sell to Strong Buy built from five **factor grades** (Valuation, Growth, Profitability, Momentum, EPS Revisions), each graded A+ to F *relative to the stock's sector* | Our **factor grades** (A to F) for Value, Growth, Profitability, Momentum and Safety, graded against the rest of the watchlist, rolled into one 1-5 rating |
| **Zacks** | Zacks Rank 1 (Strong Buy) to 5 (Strong Sell), driven mainly by analyst earnings-estimate revisions | A single headline number so a stock can be judged at a glance, with the formula shown openly |
| **Morningstar** | Fair value estimate, star rating (price vs fair value), **economic moat** and uncertainty ratings | Analyst price target vs price ("upside"), and the moat/business checklist from the investing guide |
| **Simply Wall St** | The **Snowflake**: a five-axis picture of Value, Future growth, Past performance, Health and Dividends | A five-axis **radar chart** of the factor grades on every stock page |
| **Finviz** | Very fast **screener** with dozens of filters, and the market heat map | A filterable, sortable **screener** across all 90 watchlist stocks, plus a heat map by category |
| **TipRanks** | Smart Score 1-10, analyst consensus, insider trading and hedge-fund activity in one place | Insider buying/selling and **famous-fund (13F)** ownership on each stock |
| **Dataroma / WhaleWisdom** | What "superinvestors" (Buffett, Ackman, Burry...) hold, from SEC 13F filings | A **Superinvestors** page built from SEC EDGAR 13F filings: top holdings and last-quarter changes |
| **Investopedia / broker learning centers** | Beginner education | A **Learn** page based on the "Stock Market Investing Guide for Beginners" doc |

## What makes ours different

1. **Risk first.** None of the big sites lead with "how bad could this get?". We show the
   1-10 risk score (volatility, worst drop, beta, Sharpe, debt...) from the `stock_risk`
   checker on every stock, with a fit check for low / medium / high risk tolerance.
2. **Signals are backtested in public.** Each stock page shows whether the timing signals
   (200-day average, golden cross, RSI dip-buying) would actually have beaten simply holding
   over the last 10 years. Most advice sites never show this.
3. **Transparent formulas.** Every grade is explained on the Method page; nothing is a
   black box, and nothing is behind a paywall.
4. **Curated universe.** It starts from the researched "Projected High-Growth Stocks
   2026-2027" list (90 stocks, 11 categories), with the growth driver, forecast and main
   risk for each one.

## Sources used for this project

- Google Sheet **Projected High-Growth Stocks 2026-2027** (Growth Stocks tab, 90 rows)
  → `data/watchlist.csv`. Other tabs (Paper Test, Daily Signals, Berkshire portfolio) informed
  the paper-portfolio and superinvestor features.
- Google Doc **Stock Market Investing Guide for Beginners** → the Learn page.
- Repo **Starter-test-Grounds-** (`src/stock_risk`) → risk score, timing signals, backtests,
  13F parsing. Vendored into `pipeline/stock_risk/`.
