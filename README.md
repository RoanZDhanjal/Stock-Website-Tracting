# StockScope: growth-stock research website

A free, transparent stock research site modeled on the best parts of Motley Fool, Seeking Alpha,
Morningstar, Simply Wall St, Finviz, TipRanks and Dataroma (see [docs/research.md](docs/research.md)).

> **Educational tool, not financial advice.** Scores and signals describe past prices and reported
> fundamentals. A low-cost S&P 500 index fund is the benchmark to beat.

## What's on the site

| Page | What it shows |
| --- | --- |
| **Home** | The daily page. The headline, the sentence under it and "What changed" are written from the day's numbers by fixed rules (`site/js/story.js` lists them): a big market day first, then a day when almost everything went one way, an industry or a single stock that stands out, and on quiet days how industries have done this year. The chart shows the typical (middle) stock of each industry, today or this year. Beside it: the best-rated stocks for the visitor's risk level. Below: their watchlist with changes since the last visit, what changed (forecasts, timing signals, new highs, biggest moves) and a preview of the stock map. Settings choose the sections and their order. |
| **Market** | S&P 500 / Nasdaq / Dow / Russell tiles, the latest signal changes, today's biggest moves (up and down in one card), a heat map grouped by the six sectors (1D / 1W / 1M / YTD), buy-the-dip setups, insider buying, superinvestor favorites |
| **Galaxy** | Every stock on one map, three ways (`site/js/galaxy.js`). **Map** (the default): risk score across, quant rating up, split into four labelled corners at risk 6 and quant 3.5, so the strongest stocks with low or medium risk sit top-left; bubble size is company size, color its group; hover or tap for numbers, click to open, arrow keys step through stocks. **3D**: the same map tilts round into 3D (three.js, loaded only then) with revenue growth as depth; drag, pinch, arrow keys. **Heat map**: a tile per stock grouped by sector, sized by company size and colored by today's move or rating. Groups can be switched off, stocks outside your risk level fade, watchlist stocks get a ring, and every stock is in a table below. A small map preview sits on Home |
| **Screener** | Every stock on the research list, filter by sector (one menu: a whole sector or one category inside it), size, risk, signal, trend, quant score, or your watchlist; sort any column. Filters live in the address, so a screen can be bookmarked or shared, and **Save this screen** keeps it under a name. The risk filter starts at the visitor's risk level |
| **Stock page** | A plain-English summary at the top (strengths and weaknesses from the grades, then risk, trend and signal; `site/js/verdict.js`); an interactive price chart (TradingView Lightweight Charts, `site/js/pricechart.js`): daily candles up to 1 year and weekly candles for 3 and 5 years, or a simple line, with 50/200-day averages, volume, the stop-loss line, insider buys marked, a readout that follows your cursor or finger, and drag/pinch to scroll and zoom; quant rating with a 6-factor radar (value, growth, profitability, momentum, estimate revisions, safety), graded against same-sector stocks when the list has 8 or more; timing signal; 1-10 risk score breakdown; 10-year backtest of timing rules vs buy & hold; the research thesis (growth driver, forecast, main risk, source); key numbers; analyst targets, whether earnings estimates are being raised or cut, and short interest; insider trades; Congress trades in it; famous funds holding it; a pre-buy checklist |
| **Compare** | Up to 4 stocks side by side: performance chart vs SPY (3M-5Y), overlaid factor radar, "at a glance" winners, a 55-row metrics table with ★ on the best value in each row, and a return-correlation grid that shows whether owning them together really diversifies. Tick stocks in the screener or use the quick picks. |
| **Paper portfolio** | Trade with fake money at real closing prices (including back-dated trades), with stop-loss and target alerts, a chart against "the same money in SPY", allocation and concentration checks, undo, and several portfolios. **Import your own** from a CSV file, cells pasted from Google Sheets or Excel, or a Google Sheets link that re-syncs each time you open it; trade lists and holdings snapshots both work, with a downloadable template. Export trades as CSV. Covers the 124 researched stocks plus about 175 popular stocks and ETFs (`data/extra_tickers.csv`). Saved in the visitor's browser only. |
| **Alerts** | What changed across the list, by day: timing-signal changes, golden / death crosses, crossing the 200-day average, RSI above 70 or below 30, moves of 5%+ in a day, new 52-week highs, insider buying and analysts cutting or raising next year's earnings estimate by 2%+ in a week. Filter by all stocks / your watchlist / your paper holdings, by period and by type. A "For you" box (and a badge in the nav) flags paper holdings past their stop or target, earnings within a week, and recent signal changes and estimate cuts or raises on stocks you follow. Stock pages show a 30-day signal strip. |
| **Top 10 funds of the week** | 65 popular ETFs ranked once a week by the projected growth of what they own: analysts' next-year sales and earnings growth for each fund's top holdings (blended 60/40, each held between -50% and +100%), averaged by weight. Each fund's bar is split into what each holding adds, with fee, past returns, worst drop, a holdings table, the rest of the ranking, funds that didn't qualify and why, and how past weeks' picks have done against the S&P 500. A weekly write-up ("This week's take") is added on top; see [The weekly fund write-up](#the-weekly-fund-write-up) |
| **Congress trades** | Stock trades that members of Congress reported in the past year (about 11,000 trades by about 140 members), read every weekday from the official House and Senate filings (`pipeline/congress.py`, `site/js/congress.js`). **Nancy Pelosi** (her husband Paul Pelosi's trades) and **Ro Khanna** (mostly family trusts for his children) are pinned at the top, each with buys and sells, estimated dollars, the biggest net buys and sells by stock, their latest trades and how their stock buys have done since against the S&P 500. Below: the most bought and most sold stocks of the past 90 days, every trade with filters (chamber, party, buys or sells, member or ticker) and how each stock has moved since, and the members who trade most. Each member has a page with all their trades and links to the original filings; each stock page has a Congress trades card. |
| **Superinvestors** | Latest 13F holdings and quarter-over-quarter changes for 13 funds (Buffett, Ackman, Burry, Dalio, Druckenmiller, Tepper, Cathie Wood, ...) |
| **Learn** | The beginner's investing guide, condensed, and a plain-English glossary. The same definitions open in place when you tap a dotted word or a **?** anywhere on the site (`site/js/glossary.js`). |
| **Method** | Every formula used on the site |
| **Settings** | Four groups with jump links at the top (About you, Look and feel, Home and screens, Your data). Saved in the browser only (`site/js/prefs.js`): risk level, style (Daily, the default, or the older Aurora and Classic), light / dark / match-my-device theme, Aurora's glow color (violet, cyan, pink, lime), text size, calm mode (no glow or movement), detail level (Beginner hides advanced numbers and adds plain-English notes; Pro tightens tables), what Home shows and in what order, the page the site opens on, sectors you care about (Home picks, the Galaxy and an Alerts filter), which alert types you get, hiding dollar amounts in the paper portfolio, colors for gains and losses (Daily's blue and red, the usual green and red, or blue and orange), chart style, saved screens, page-view opt-out, **backup to a file and restore** on another device, and delete everything |
| **About** | Disclaimer (not investment advice), privacy (no accounts or cookies; data stays in the browser; optional GoatCounter page-view counts with an opt-out) and data sources |

**On every page:** search with suggestions as you type (it forgives small typos; press `/` to jump to it). On phones the menu is a
bottom tab bar, and the site can be installed to the home screen like an app (`site/manifest.webmanifest`, `site/icons/`); once
visited it still opens offline with the last data it saw (`site/sw.js`). Pages are checked with axe-core for WCAG 2.1 AA in light
mode, dark mode and on a phone.

**Look:** the site uses the Daily look, modelled on a newspaper: white pages (or dark ones, following the device), Newsreader
headlines over Libre Franklin text, a black bar with a red tab, and rules between sections instead of boxes. It is a block of
CSS in `site/css/style.css` (`:root[data-look="daily"]`); `index.html` sets it on `<html>` so it shows from the first paint.
The older looks, Aurora (always dark, glowing) and Classic (white and blue boxes), are still in Settings, or open any address
with `?look=aurora` or `?look=classic` before the `#`.

## Where it comes from

- **Stock list:** the [StockScope - Growth Stocks](https://docs.google.com/spreadsheets/d/1LJ5hqz4PP2LxoSNy3hwX12adKTFrJHwP-WONvko6StA/edit)
  Google Sheet (Growth Stocks tab). Every build downloads it, so the site follows the sheet. See
  [Adding or removing companies](#adding-or-removing-companies).
- **Analysis code:** `pipeline/stock_risk/` is copied from the `stock_risk` package in the
  Starter-test-Grounds- repo (commit `984adfa`): risk score, timing signals, backtest, 13F parsing.
  `pipeline/ratings.py` adds the factor grades and quant score; `pipeline/build.py` fetches data
  and writes the JSON the website reads.
- **Learn page:** the *Stock Market Investing Guide for Beginners* Google Doc.
- **Live data:** Yahoo Finance (via `yfinance`) and SEC EDGAR.
- **Congress trades:** the House Clerk's [financial disclosure](https://disclosures-clerk.house.gov/FinancialDisclosure)
  index and Periodic Transaction Report PDFs, and the Senate's [eFD search](https://efdsearch.senate.gov/search/).
  Typed House reports are read as text (`pdftotext`); scanned ones in the grid layout that Ro Khanna's
  and Michael McCaul's accountants use are read with OCR (`tesseract`), and their company names are
  matched to tickers with the SEC's ticker list. Handwritten paper filings are linked, not read.
  Parties come from [congress-legislators](https://github.com/unitedstates/congress-legislators).
  Each filing is read once: the last `congress.json` (in the repository and on the live site) is the cache.

## Layout

```
data/watchlist_sheet.json which Google Sheet holds the research list
data/watchlist.csv       backup copy of that list, used if the sheet can't be read
data/extra_tickers.csv   popular stocks/ETFs priced for paper portfolios (no ratings)
data/fund_universe.csv   the ETFs the weekly fund ranking chooses from
data/fund_weeks/         one file per week: that week's frozen ranking plus its write-up
pipeline/                Python: fetch data, score, grade, write JSON
  build.py               entry point
  ratings.py             factor grades (A+..F) and 1-5 quant score
  alerts.py              signal history and alert events, rebuilt from prices
  topfunds.py            Top 10 funds of the week (site/data/topfunds.json)
  congress.py            Congress members' trades from the House and Senate filings (site/data/congress.json)
  stock_risk/            risk score, signals, backtest, 13F (copied from Starter-test-Grounds-)
site/                    the static website (plain HTML/CSS/JS, no build step)
  data/                  generated JSON (summary.json, funds.json, benchmarks.json, stocks/<T>.json, prices/<T>.json)
  js/importer.js         reads CSV / pasted cells / Google Sheets links for the paper portfolio
  js/pricechart.js       the interactive stock price chart
  js/prefs.js            visitor settings: risk level, colors, saved screens, backup / restore
  js/galaxy.js           the 3D stock map (Galaxy page and the Home preview)
  js/topfunds.js         the Top 10 funds of the week page
  js/live.js             daytime prices laid over the daily build
  js/story.js            writes Home's headline and "What changed" from the numbers
  js/congress.js         the Congress trades pages and the stock page's Congress card
  vendor/                copied in so the site needs no outside servers: TradingView Lightweight Charts (Apache 2.0),
                         three.js 0.188 cut down to what the Galaxy uses (MIT, three/README.txt says how to rebuild it),
                         the fonts: Newsreader and Libre Franklin, and Space Grotesk for Aurora (OFL 1.1)
tests/                   pytest; tests/js/ has Node tests for the browser code
.github/workflows/       weekday data refresh + GitHub Pages deploy; daytime prices
```

## The weekly fund write-up

The ranking is made on the first build of each week and then kept for the week (the site reuses the copy already
online). A file in `data/fund_weeks/<monday>.json` wins over both, and that's where the weekly write-up goes:

```bash
python -m pipeline.topfunds --save     # ranks this week now and writes data/fund_weeks/<monday>.json
```

then add a `notes` object to that file: `summary` (a paragraph), `picks` (`{"SMH": "short take", ...}` for the top 10),
`written_on` (date) and `sources` (`[{"title": ..., "url": ...}]`). Commit it and the next build shows it. A Claude
scheduled task does this every Monday and opens a pull request to merge. To change which funds are considered, edit
`data/fund_universe.csv`. Mutual funds are left out on purpose: Yahoo's price history for them misses year-end
payouts, so their returns would look far worse than they were.

## Adding or removing companies

Edit the [Growth Stocks sheet](https://docs.google.com/spreadsheets/d/1LJ5hqz4PP2LxoSNy3hwX12adKTFrJHwP-WONvko6StA/edit):
add a row with at least a **Ticker** (the Yahoo Finance symbol, e.g. `BRK-B`) and a **Company**, or
delete a row. Fill in the other columns if you like; a blank Category shows as "Other", and
Projected growth is a plain percent number (`107` or `107%`).

- The site picks the change up at the next weekday build (about 5:17pm New York time). To update
  it now, open the repository's **Actions** tab, choose **Refresh data and deploy site** and press
  **Run workflow**. It takes 5-10 minutes.
- Keep the header row as it is. Columns can be moved, but the build finds them by their names.
- The sheet must stay shared as **Anyone with the link can view**: the build reads it without
  signing in. Anyone with the link can see it, but only you can edit it.
- If the sheet can't be read, the build uses the backup copy in `data/watchlist.csv` and the
  Actions run shows a yellow warning. A ticker Yahoo has no data for is skipped and listed in the
  run's log.
- To refresh the backup copy from the sheet: `python -m pipeline.sheet --save`, then commit
  `data/watchlist.csv`.

## Run it locally

Install Python 3.11+ and the requirements:

```bash
pip install -r requirements.txt
```

Refresh the data (about 5-10 minutes for ~125 stocks and 13 funds; the first Congress trades run takes
another 10 minutes to read a year of filings, later runs only read new ones):

```bash
SEC_USER_AGENT="Your Name you@example.com" python -m pipeline.build
```

For a quick test on a few stocks without the SEC downloads:

```bash
python -m pipeline.build --only NVDA AMD MU --no-funds
```

Add `--no-sheet` to use `data/watchlist.csv` instead of the Google Sheet, and `--no-congress` to skip
the Congress trades. Those need `pdftotext`, `pdfimages` and `tesseract` (on Ubuntu:
`sudo apt-get install poppler-utils tesseract-ocr`); `python -m pipeline.congress` refreshes them alone.

Serve the site and open http://localhost:8000:

```bash
python -m http.server 8000 -d site
```

Run the tests (Python pipeline, then the spreadsheet importer):

```bash
pip install pytest && python -m pytest
```

```bash
node --test tests/js/*.test.mjs
```

## Put it online

Step-by-step guide, including a custom domain and a pre-launch checklist:
**[docs/going-public.md](docs/going-public.md)**. The short version:

The workflow in `.github/workflows/update-site.yml` rebuilds the data every weekday after the
market closes, checks it (`pipeline/check.py`) and deploys `site/` to GitHub Pages. If the check
finds something wrong, the site keeps its last good version and GitHub emails you.

A second workflow, `.github/workflows/quotes.yml`, starts each morning and fetches the latest prices every
5 minutes until the market shuts (`pipeline/daytime.py`). It puts them on the `quotes` branch, which holds only
that file. The pages read it from there (`site/js/live.js`; the address is `quotes` in `window.SITE`).
GitHub's timer often starts runs late, and some days not at all, so there are several spare start times. If prices
still aren't updating, start the day's run by hand: **Actions → Daytime prices → Run workflow**. Grades and
signals always use closing prices.

To turn it on:

1. Repository **Settings → Pages → Source: GitHub Actions**. (Pages on a *private* repository
   needs a paid GitHub plan; otherwise make the repo public or host `site/` anywhere static,
   such as Netlify or Cloudflare Pages.)
2. Optional: **Settings → Secrets and variables → Actions → Variables**, add `SEC_USER_AGENT`
   with your name and email, as the SEC asks automated tools to identify themselves.
3. **Actions → Refresh data and deploy site → Run workflow** for the first deploy.

### Page-view stats (GoatCounter)

1. Sign up free at [goatcounter.com](https://www.goatcounter.com) and pick a site code, for example `stockscope`
   (your dashboard will be at `stockscope.goatcounter.com`).
2. In `site/js/content.js`, set `goatcounter: "stockscope"` (your code) in `window.SITE` and push to `main`.
3. Open the dashboard to see visits per page (`/`, `/screener`, `/stock/NVDA`, ...), where visitors came from,
   browsers, screen sizes and countries.

Counting is off while the code is empty. It never runs on localhost, skips browsers that send Do Not Track or
Global Privacy Control, and anyone (you included) can switch it off for their browser on the About page.
GoatCounter's `count.js` is served from `site/vendor/goatcounter/`.

## Ideas for next steps

- Earnings calendar page from `next_earnings`
- Email or push delivery for alerts (needs a small server or a scheduled job with mail credentials)
