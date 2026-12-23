"""Build the JSON data files the website reads.

    python -m pipeline.build                 # all stocks in the Google Sheet + 13F funds
    python -m pipeline.build --no-sheet      # use data/watchlist.csv instead of the sheet
    python -m pipeline.build --only NVDA AMD # quick test on a few tickers
    python -m pipeline.build --no-funds      # skip SEC 13F downloads
    python -m pipeline.build --no-congress   # skip the Congress trades (pipeline/congress.py)

Writes site/data/summary.json, site/data/stocks/<TICKER>.json and site/data/funds.json, and (through
pipeline/congress.py) site/data/congress.json.
Data: Yahoo Finance (via yfinance) and SEC EDGAR. Educational, not financial advice.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

import pandas as pd

from . import alerts, congress, quotes, ratings, sheet, topfunds
from .stock_risk import data as yfdata
from .stock_risk import investors, metrics, timing
from .stock_risk.scoring import TOLERANCE, Fundamentals, score

ROOT = Path(__file__).resolve().parent.parent
WATCHLIST = ROOT / "data" / "watchlist.csv"
EXTRA = ROOT / "data" / "extra_tickers.csv"     # popular stocks/ETFs with price history only (for paper portfolios)
OUT = ROOT / "site" / "data"
# Where the site is published. Estimate-cut alerts from earlier builds are read back from here.
SITE_URL = os.environ.get("STOCKSCOPE_SITE_URL", "https://roanzdhanjal.github.io/Stock-Website-Tracting").rstrip("/")
BENCHMARKS = {"SPY": "S&P 500", "QQQ": "Nasdaq 100", "DIA": "Dow Jones", "IWM": "Russell 2000"}
CHART_YEARS = 5          # price history shipped to the browser
BACKTEST_YEARS = 10      # history used for the timing backtest
ALERT_DAYS = 30          # days of signal history rebuilt for alerts
FEED_DAYS = 20           # trading days of alerts in summary.json


# ---------- helpers ----------

def num(x, nd: int = 4):
    """JSON-safe rounded float (None for missing/NaN/inf)."""
    if x is None:
        return None
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    if math.isnan(x) or math.isinf(x):
        return None
    return round(x, nd)


def pct_change(prices: pd.Series, days: int):
    if len(prices) <= days:
        return None
    return num(prices.iloc[-1] / prices.iloc[-1 - days] - 1)


def ytd_change(prices: pd.Series):
    this_year = prices[prices.index.year == prices.index[-1].year]
    before = prices[prices.index < this_year.index[0]]
    if before.empty:
        return None
    return num(prices.iloc[-1] / before.iloc[-1] - 1)


def load_watchlist(path: Path = WATCHLIST) -> list[dict]:
    with open(path, newline="") as f:
        rows = list(csv.DictReader(f))
    return _clean_watchlist(rows)


def _clean_watchlist(rows: list[dict]) -> list[dict]:
    for r in rows:
        r["ticker"] = r["ticker"].strip().upper()
        g = r.get("projected_growth", "").strip()
        r["projected_growth"] = float(g) / 100 if g else None
    return rows


def load_research_list(use_sheet: bool = True, config: Path = sheet.CONFIG,
                       backup: Path = WATCHLIST) -> tuple[list[dict], str]:
    """The research list from the Google Sheet, or the backup CSV if the sheet can't be read."""
    cfg = sheet.load_config(config) if use_sheet else None
    if cfg:
        try:
            rows, warnings = sheet.fetch_rows(cfg)
            for w in warnings:
                print(f"  Sheet warning: {w}")
            print(f"Research list: {len(rows)} companies from the Google Sheet ('{cfg.get('tab', '')}').")
            return _clean_watchlist(rows), "sheet"
        except Exception as e:
            msg = f"Could not read the Google Sheet ({e}); using {backup.name} instead."
            print(f"::warning::{msg}" if os.environ.get("GITHUB_ACTIONS") else f"WARNING: {msg}")
    rows = load_watchlist(backup)
    print(f"Research list: {len(rows)} companies from {backup.name}.")
    return rows, "file"


_SUFFIXES = {"inc", "corp", "corporation", "co", "company", "ltd", "limited", "plc", "holdings",
             "holding", "group", "the", "sa", "nv", "ag", "se", "llc", "lp", "class", "cl", "com",
             "new", "del", "adr", "ads", "sponsored", "a", "b", "c", "&"}


def load_extra(path: Path = EXTRA, skip: set[str] = frozenset()) -> list[dict]:
    """Extra tickers (deduplicated, minus any already covered in full)."""
    if not path.exists():
        return []
    out, seen = [], set(skip)
    with open(path, newline="", encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            t = (r.get("ticker") or "").strip().upper()
            if t and t not in seen:
                seen.add(t)
                out.append({"ticker": t, "name": (r.get("name") or t).strip(), "kind": (r.get("kind") or "stock").strip()})
    return out


def build_extra_prices(rows: list[dict], workers: int = 4, lost: set[str] = frozenset(),
                       as_of: pd.Timestamp | None = None) -> tuple[list[dict], list[dict]]:
    """Write site/data/prices/<T>.json (5 years of closes) and return (summary entries, errors)."""
    (OUT / "prices").mkdir(parents=True, exist_ok=True)

    def work(r):
        try:
            p = yfdata.fetch_prices(r["ticker"], f"{CHART_YEARS}y", lost)
        except Exception as e:
            return r, None, str(e)
        with open(OUT / "prices" / f"{r['ticker']}.json", "w") as fh:
            json.dump({**r, "dates": [d.strftime("%Y-%m-%d") for d in p.index], "close": [num(v, 2) for v in p.values]},
                      fh, separators=(",", ":"))
        entry = {**r, "price": num(p.iloc[-1], 2), "change_1d": pct_change(p, 1)}
        try:
            still_trades(p, as_of)
        except Ended as e:      # kept at its last price for the paper portfolios that hold it
            entry.update(change_1d=None, ended=e.day)
        return r, entry, None

    done, errors = [], []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for r, entry, err in pool.map(work, rows):
            if entry:
                done.append(entry)
            else:
                errors.append({"ticker": r["ticker"], "error": err})
                print(f"  {r['ticker']}: skipped ({err})", file=sys.stderr)
    return done, errors


class Ended(ValueError):
    """The stock stopped trading: it was bought, merged or delisted."""

    def __init__(self, day: str):
        super().__init__(f"no longer trades: last price {day}")
        self.day = day


def still_trades(prices: pd.Series, as_of: pd.Timestamp | None) -> None:
    """Refuse a stock whose prices stopped over a week ago."""
    if as_of is not None and prices.index[-1] < as_of - timedelta(days=7):
        raise Ended(str(prices.index[-1].date()))


def name_key(name: str) -> tuple[str, ...]:
    """First two meaningful words of a company name, for matching 13F issuer names to tickers."""
    words = [w for w in re.split(r"[^a-z0-9&]+", name.lower()) if w and w not in _SUFFIXES]
    return tuple(words[:2])


def names_match(a: tuple[str, ...], b: tuple[str, ...]) -> bool:
    if not a or not b:
        return False
    if set(a) == set(b):
        return True
    if len(a) == 1 or len(b) == 1:
        return a[0] == b[0] and len(a[0]) >= 4
    return False


# ---------- per-stock data ----------

def fetch_info(ticker: str) -> dict:
    import yfinance as yf
    for attempt in range(3):
        try:
            return yf.Ticker(ticker).info or {}
        except Exception:
            time.sleep(1 + attempt)
    return {}


@lru_cache(maxsize=None)
def fx_rate(code: str, into: str = "USD") -> float | None:
    """What one unit of a currency is worth in another."""
    pair = f"{code}{into}=X"
    try:
        return quotes.daily_closes([pair], "5d")[pair][1][-1]
    except (KeyError, IndexError):
        return None


def in_share_currency(info: dict, rate=fx_rate) -> dict:
    """Yahoo's facts with the company's accounts in the currency its shares trade in. Yahoo leaves them as
    reported and divides one by the other: TSMC's value in dollars over sales in Taiwan dollars made its
    shares look 30 times cheaper than they are."""
    shares, books = info.get("currency"), info.get("financialCurrency")
    if not shares or not books or shares == books:
        return info
    k, out = rate(books, shares), dict(info)
    for key in ("totalRevenue", "freeCashflow", "ebitda", "totalDebt", "totalCash"):
        out[key] = info[key] * k if k and info.get(key) is not None else None
    cap, sales, ebitda = info.get("marketCap"), out["totalRevenue"], out["ebitda"]
    out["priceToSalesTrailing12Months"] = cap / sales if cap and sales else None
    out["enterpriseToEbitda"] = ((cap + (out["totalDebt"] or 0) - (out["totalCash"] or 0)) / ebitda
                                 if cap and ebitda and ebitda > 0 else None)
    out["priceToBook"] = None           # its own currency isn't stated
    return out


def eps_in_share_currency(f: dict, info: dict, rate=fx_rate) -> dict:
    """The analysts' profit estimates in the share's currency too. Yahoo converts some companies' and not
    others', so compare with its forward earnings per share, which is always converted."""
    shares, books, eps, fwd = info.get("currency"), info.get("financialCurrency"), f.get("eps_estimate"), info.get("forwardEps")
    if not shares or not books or shares == books or not eps or not fwd:
        return f
    k = rate(books, shares)
    if k and abs(fwd / eps - k) < abs(fwd / eps - 1):
        for key in ("eps_estimate", "eps_estimate_7d"):
            f[key] = num(f[key] * k, 2) if f.get(key) is not None else None
    return f


def margin(x):
    """A share of sales, or None where Yahoo has no answer: it gives 0 to companies without sales, and over
    100% when the sales are too small to divide by (NuScale: 9,099%)."""
    x = num(x)
    return x if x and x <= 1 else None


def fundamentals_from_info(info: dict, ticker: str) -> dict:
    de = info.get("debtToEquity")
    revenue = info.get("totalRevenue")
    fcf = info.get("freeCashflow")
    price = info.get("currentPrice") or info.get("regularMarketPrice")
    target = info.get("targetMeanPrice")
    div = info.get("dividendYield")
    return {
        "name": info.get("longName") or info.get("shortName") or ticker,
        "industry": info.get("industry"),
        "yahoo_sector": info.get("sector"),
        "country": info.get("country"),
        "website": info.get("website"),
        "employees": info.get("fullTimeEmployees"),
        "summary": (info.get("longBusinessSummary") or "")[:1200],
        "market_cap": info.get("marketCap"),
        "trailing_pe": num(info.get("trailingPE"), 2),
        "forward_pe": num(info.get("forwardPE"), 2),
        "peg": num(info.get("pegRatio") or info.get("trailingPegRatio"), 2),
        "price_to_sales": num(info.get("priceToSalesTrailing12Months"), 2),
        "price_to_book": num(info.get("priceToBook"), 2),
        "ev_to_ebitda": num(info.get("enterpriseToEbitda"), 2),
        "revenue_growth": num(info.get("revenueGrowth")),
        "earnings_growth": num(info.get("earningsGrowth")),
        "gross_margin": margin(info.get("grossMargins")),
        "operating_margin": margin(info.get("operatingMargins")),
        "profit_margin": margin(info.get("profitMargins")),
        "roe": num(info.get("returnOnEquity")),
        "fcf": num(fcf, 0),
        "fcf_margin": num(fcf / revenue) if fcf and revenue else None,
        "revenue": num(revenue, 0),
        "debt_to_equity": num(de / 100) if de is not None else None,   # Yahoo reports a percent
        "current_ratio": num(info.get("currentRatio"), 2),
        "dividend_yield": num(div / 100) if div is not None else None,   # yfinance reports a percent
        "beta_yahoo": num(info.get("beta"), 2),
        "fifty_two_week_high": num(info.get("fiftyTwoWeekHigh"), 2),
        "fifty_two_week_low": num(info.get("fiftyTwoWeekLow"), 2),
        "avg_volume": info.get("averageVolume"),
        "analyst_target_mean": num(target, 2),
        "analyst_target_high": num(info.get("targetHighPrice"), 2),
        "analyst_target_low": num(info.get("targetLowPrice"), 2),
        "analyst_rating": info.get("recommendationKey"),
        "analyst_rating_mean": num(info.get("recommendationMean"), 2),   # 1 = strong buy, 5 = sell
        "analyst_count": info.get("numberOfAnalystOpinions"),
        "analyst_upside": num(target / price - 1) if target and price else None,
        **short_interest_from_info(info),
    }


def short_interest_from_info(info: dict) -> dict:
    """Short interest as Yahoo reports it (exchange data, published twice a month)."""
    shares, prior, when = info.get("sharesShort"), info.get("sharesShortPriorMonth"), info.get("dateShortInterest")
    try:
        date = datetime.fromtimestamp(int(when), timezone.utc).strftime("%Y-%m-%d") if when else None
    except (TypeError, ValueError, OSError):
        date = None
    return {
        "short_pct_float": num(info.get("shortPercentOfFloat")),
        "short_ratio": num(info.get("shortRatio"), 2),          # days to cover at average volume
        "short_change": num(shares / prior - 1) if shares and prior else None,
        "short_date": date,
    }


REVISION_KEYS = ("eps_period", "eps_estimate", "eps_estimate_7d", "eps_rev_7d", "eps_rev_30d", "eps_rev_90d", "eps_up_7d", "eps_down_7d",
                 "eps_up_30d", "eps_down_30d", "eps_rev_breadth")


def revisions_from_tables(trend: pd.DataFrame | None, revs: pd.DataFrame | None) -> dict:
    """How analysts' EPS estimate for the next fiscal year has moved (this year's if next is missing)."""
    out = dict.fromkeys(REVISION_KEYS)
    if trend is None or getattr(trend, "empty", True):
        return out
    trend = trend.rename(columns=str.lower)
    period = next((p for p in ("+1y", "0y") if p in trend.index and _ok(trend.loc[p].get("current"))), None)
    if period is None:
        return out
    row = trend.loc[period]
    cur = float(row["current"])

    def change(col):
        old = row.get(col)
        return num((cur - old) / abs(old)) if _ok(old) and abs(old) >= 0.05 else None

    out.update(eps_period="next fiscal year" if period == "+1y" else "this fiscal year",
               eps_estimate=num(cur, 2), eps_estimate_7d=num(row.get("7daysago"), 2) if _ok(row.get("7daysago")) else None,
               eps_rev_7d=change("7daysago"), eps_rev_30d=change("30daysago"),
               eps_rev_90d=change("90daysago"))
    if revs is not None and not getattr(revs, "empty", True) and period in revs.index:
        r = revs.rename(columns=str.lower).loc[period]
        up7, down7 = r.get("uplast7days"), r.get("downlast7days")
        if _ok(up7) and _ok(down7):
            out.update(eps_up_7d=int(up7), eps_down_7d=int(down7))
        up, down = r.get("uplast30days"), r.get("downlast30days")
        if _ok(up) and _ok(down):
            out.update(eps_up_30d=int(up), eps_down_30d=int(down),
                       eps_rev_breadth=num((up - down) / (up + down)) if up + down else 0.0)
    return out


def _ok(x) -> bool:
    try:
        return x is not None and not math.isnan(float(x))
    except (TypeError, ValueError):
        return False


def published(ticker: str) -> dict:
    """The stock's data as the live site has it, or {}."""
    import urllib.request
    try:
        url = f"{SITE_URL}/data/stocks/{ticker}.json"
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "StockScope-build"}),
                                    timeout=15) as r:
            return json.loads(r.read())
    except Exception:
        return {}


def estimate_revisions(ticker: str) -> dict:
    import yfinance as yf
    try:
        tk = yf.Ticker(ticker)
        return revisions_from_tables(tk.eps_trend, tk.eps_revisions)
    except Exception:
        return dict.fromkeys(REVISION_KEYS)


def insider_summary(ticker: str, days: int = 183) -> dict:
    import yfinance as yf
    out = {"window_days": days, "buys": 0, "buy_value": 0.0, "sells": 0, "sell_value": 0.0, "recent": []}
    try:
        tx = yf.Ticker(ticker).insider_transactions
    except Exception:
        return out
    if tx is None or tx.empty:
        return out
    tx = tx.copy()
    tx["Start Date"] = pd.to_datetime(tx["Start Date"], errors="coerce")
    recent = tx[tx["Start Date"] >= datetime.now() - timedelta(days=days)]
    text = recent["Text"].fillna("").str.lower()
    buys, sells = recent[text.str.startswith("purchase")], recent[text.str.startswith("sale")]
    out.update(buys=len(buys), buy_value=num(buys["Value"].fillna(0).sum(), 0),
               sells=len(sells), sell_value=num(sells["Value"].fillna(0).sum(), 0))
    trades = pd.concat([buys.assign(kind="Buy"), sells.assign(kind="Sell")]).sort_values("Start Date", ascending=False)
    for _, r in trades.head(8).iterrows():
        out["recent"].append({
            "date": r["Start Date"].strftime("%Y-%m-%d"),
            "insider": str(r.get("Insider", "")).title(),
            "position": str(r.get("Position", "") or ""),
            "kind": r["kind"],
            "shares": num(r.get("Shares"), 0),
            "value": num(r.get("Value"), 0),
        })
    return out


def next_earnings(ticker: str):
    import yfinance as yf
    try:
        dates = (yf.Ticker(ticker).calendar or {}).get("Earnings Date") or []
    except Exception:
        return None
    today = datetime.now().date()
    future = sorted(str(d) for d in dates if hasattr(d, "year") and d >= today)
    return future[0] if future else None


def analyse_stock(row: dict, market: pd.Series, lost: set[str] = frozenset()) -> dict:
    t = row["ticker"]
    ohlc = yfdata.fetch_history(t, f"{BACKTEST_YEARS}y", lost)
    prices = ohlc["Close"]
    still_trades(prices, market.index[-1])
    before = published(t)
    info = in_share_currency(fetch_info(t))
    facts_date = str(datetime.now(timezone.utc).date())
    if info.get("marketCap") or not before.get("facts_date"):
        f = fundamentals_from_info(info, t)
        f.update(eps_in_share_currency(estimate_revisions(t), info))
    else:       # Yahoo limits how often it can be asked: keep the last facts it gave
        f, facts_date = {**before["profile"], **before["fundamentals"]}, before["facts_date"]
        target = f.get("analyst_target_mean")
        f["analyst_upside"] = num(target / prices.iloc[-1] - 1) if target else None
    fund = Fundamentals(name=f["name"], sector=row["sector"], pe_ratio=f["trailing_pe"],
                        debt_to_equity=f["debt_to_equity"], profit_margin=f["profit_margin"],
                        revenue_growth=f["revenue_growth"], market_cap=f["market_cap"])
    five = prices[prices.index >= prices.index[-1] - pd.DateOffset(years=CHART_YEARS)]
    risk = score(t, five, market, fund)

    sig = backtest = None
    hist, evts = [], []
    try:
        s = timing.current_signals(prices)
        sig = {"price": num(s.price, 2), "sma50": num(s.sma50, 2), "sma200": num(s.sma200, 2),
               "rsi": num(s.rsi, 1), "pct_below_high": num(s.pct_below_high), "trend": s.trend,
               "action": s.action, "reason": s.reason, "add_below": num(s.add_below, 2),
               "stop_loss": num(s.stop_loss, 2), "stop_pct": num(s.stop_pct)}
        backtest = [{"name": r.name, "total_return": num(r.total_return), "annual_return": num(r.annual_return),
                     "max_drawdown": num(r.max_drawdown), "time_in_market": num(r.time_in_market),
                     "trades": r.trades} for r in timing.backtest(prices)]
        bt_years = round((len(prices) - 200) / 252, 1)
        hist = alerts.signal_history(prices, ALERT_DAYS)
        evts = alerts.events(prices, hist)
    except ValueError:
        bt_years = None

    insiders = insider_summary(t)
    if hist:
        evts = evts + alerts.insider_events(insiders, hist[0]["date"])
    evts = sorted(evts + alerts.estimate_events(f, str(prices.index[-1].date()), before.get("alerts") or []),
                  key=lambda e: e["date"], reverse=True)

    sma200 = timing.sma(prices, 200).iloc[-1]
    quote = {
        "price": num(prices.iloc[-1], 2),
        "date": str(prices.index[-1].date()),
        "change_1d": pct_change(prices, 1),
        "change_5d": pct_change(prices, 5),
        "change_1m": pct_change(prices, 21),
        "change_3m": pct_change(prices, 63),
        "change_6m": pct_change(prices, 126),
        "change_1y": pct_change(prices, 252),
        "change_ytd": ytd_change(prices),
        "change_5y": pct_change(prices, 252 * 5),
        "vs_sma200": num(prices.iloc[-1] / sma200 - 1) if not math.isnan(sma200) else None,
    }

    return {
        "ticker": t,
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "facts_date": facts_date,       # when Yahoo last gave this company's facts
        "sheet": {k: row.get(k) for k in ("category", "company", "size", "sector", "driver", "projected_growth",
                                          "metric", "forecast_period", "thesis", "main_risk", "source", "source_date")},
        "profile": {k: f[k] for k in ("name", "industry", "yahoo_sector", "country", "website", "employees", "summary")},
        "quote": quote,
        "fundamentals": {k: v for k, v in f.items() if k not in ("name", "industry", "yahoo_sector", "country",
                                                                    "website", "employees", "summary")},
        "risk": {
            "score": risk.score, "level": risk.level, "flags": risk.flags,
            "annual_return": num(risk.annual_return), "points": {k: num(v, 2) for k, v in risk.points.items()},
            "values": {k: num(v) for k, v in risk.values.items()},
            "fits": {tol: risk.score <= lim for tol, lim in TOLERANCE.items()},
        },
        "signals": sig,
        "signal_history": [{k: h[k] for k in ("date", "action", "rsi")} for h in hist],
        "alerts": evts,
        "backtest": backtest,
        "backtest_years": bt_years,
        "insiders": insiders,
        "next_earnings": next_earnings(t),
        "history": chart_history(ohlc.loc[five.index]),
        "sma_seed": [num(v, 2) for v in prices[prices.index < five.index[0]].values[-199:]],
    }


def chart_history(ohlc: pd.DataFrame) -> dict:
    """Daily candles for the price chart: parallel lists, prices to the cent, volume in whole shares."""
    vol = ohlc["Volume"].fillna(0)
    return {
        "dates": [d.strftime("%Y-%m-%d") for d in ohlc.index],
        "open": [num(v, 2) for v in ohlc["Open"]],
        "high": [num(v, 2) for v in ohlc["High"]],
        "low": [num(v, 2) for v in ohlc["Low"]],
        "close": [num(v, 2) for v in ohlc["Close"]],
        "volume": [int(v) for v in vol],
    }


def grade_inputs(s: dict) -> dict:
    f, q = s["fundamentals"], s["quote"]
    followed = (f["analyst_count"] or 0) >= 3       # one or two analysts aren't a consensus
    return {
        "forward_pe": f["forward_pe"], "price_to_sales": f["price_to_sales"], "peg": f["peg"],
        "analyst_upside": f["analyst_upside"] if followed else None,
        "revenue_growth": f["revenue_growth"],
        "earnings_growth": f["earnings_growth"], "projected_growth": s["sheet"]["projected_growth"],
        "gross_margin": f["gross_margin"], "operating_margin": f["operating_margin"],
        "profit_margin": f["profit_margin"], "roe": f["roe"], "fcf_margin": f["fcf_margin"],
        "change_3m": q["change_3m"], "change_6m": q["change_6m"], "change_1y": q["change_1y"],
        "vs_sma200": q["vs_sma200"], "risk_score": s["risk"]["score"], "debt_to_equity": f["debt_to_equity"],
        **{k: f.get(k) if followed else None for k in ("eps_rev_30d", "eps_rev_90d", "eps_rev_breadth")},
        "short_pct_float": f.get("short_pct_float"),
    }


def signal_since(hist: list[dict]) -> tuple[str | None, str | None]:
    """(previous signal, date the current signal started) from a stock's signal history."""
    if not hist:
        return None, None
    cur, since, prev = hist[-1]["action"], hist[0]["date"], None
    for a, b in zip(reversed(hist[:-1]), reversed(hist[1:])):
        if a["action"] != cur:
            since, prev = b["date"], a["action"]
            break
    return prev, since


def makes_profit(f: dict) -> bool:
    """Whether the company earns money, or is expected to next year."""
    return any((f.get(k) or 0) > 0 for k in ("trailing_pe", "forward_pe"))


def summary_row(s: dict) -> dict:
    f, q, sig = s["fundamentals"], s["quote"], s["signals"] or {}
    prev, since = signal_since(s.get("signal_history") or [])
    return {
        "ticker": s["ticker"], "name": s["profile"]["name"], "company": s["sheet"]["company"],
        "category": s["sheet"]["category"], "size": s["sheet"]["size"], "sector": s["sheet"]["sector"],
        "market_sector": s["profile"]["yahoo_sector"],
        "price": q["price"], "change_1d": q["change_1d"], "change_5d": q["change_5d"], "change_1m": q["change_1m"],
        "change_ytd": q["change_ytd"], "change_1y": q["change_1y"],
        "market_cap": f["market_cap"], "forward_pe": f["forward_pe"], "revenue_growth": f["revenue_growth"],
        "profit_margin": f["profit_margin"], "analyst_upside": f["analyst_upside"],
        "analyst_rating": f["analyst_rating"], "projected_growth": s["sheet"]["projected_growth"],
        "eps_rev_90d": f.get("eps_rev_90d"), "short_pct_float": f.get("short_pct_float"),
        "risk_score": s["risk"]["score"], "risk_level": s["risk"]["level"],
        "trend": sig.get("trend"), "rsi": sig.get("rsi"), "signal": sig.get("action"),
        "signal_prev": prev, "signal_since": since,
        "quant": s["grades"]["quant"], "label": s["grades"]["label"],
        "grades": {k: v["grade"] for k, v in s["grades"]["factors"].items()},
        "makes_profit": makes_profit(f), "facts_date": s["facts_date"],
        "insider_buys": s["insiders"]["buys"], "next_earnings": s["next_earnings"],
        "funds": [h["fund"] for h in s.get("famous_funds", [])],
        "spark": [v for v in s["history"]["close"][-63:]],
    }


# ---------- famous funds (13F) ----------

def load_filing(cik: int, accession: str, period: str):
    """investors.load_filing, plus a fix for funds that still report values in $ thousands:
    if the median value per share is under $1, the values are almost certainly in thousands."""
    f = investors.load_filing(cik, accession, period)
    per_share = sorted(h.value / h.shares for h in f.holdings.values() if h.shares)
    if per_share and per_share[len(per_share) // 2] < 1:
        for h in f.holdings.values():
            h.value *= 1000
    return f


def build_funds(universe: dict[str, tuple[str, ...]]) -> dict:
    """Latest 13F for each tracked fund, its biggest positions and last-quarter changes."""
    funds, holders_by_ticker = [], {}
    popular: Counter[str] = Counter()
    popular_owners: dict[str, list[str]] = {}
    popular_ticker: dict[str, str | None] = {}

    def ticker_for(issuer: str) -> str | None:
        k = name_key(issuer)
        for t, uk in universe.items():
            if names_match(k, uk):
                return t
        return None

    for key, (cik, name, who) in investors.FUNDS.items():
        try:
            filings = investors.list_13f(cik)
            if not filings:
                continue
            latest = load_filing(cik, *filings[0])
            prev = load_filing(cik, *filings[1]) if len(filings) > 1 else None
        except Exception as e:
            print(f"  13F {name}: skipped ({e})", file=sys.stderr)
            continue
        stale = investors._stale(latest.period)
        total = latest.total or 1
        top = sorted(latest.holdings.values(), key=lambda h: -h.value)
        changes = investors.compare(latest, prev) if prev else []
        fund = {
            "key": key, "name": name, "who": who, "period": latest.period, "stale": stale,
            "previous_period": prev.period if prev else None,
            "total_value": num(latest.total, 0), "positions": len(latest.holdings),
            "top": [{"name": h.name, "ticker": ticker_for(h.name), "value": num(h.value, 0),
                     "weight": num(h.value / total)} for h in top[:15]],
            "changes": [{"name": c.name, "ticker": ticker_for(c.name), "kind": c.kind,
                         "pct_change": num(c.pct_change) if c.kind not in ("NEW", "SOLD OUT") else None,
                         "value": num(c.value, 0)} for c in changes[:25]],
            "changes_total": len(changes),
        }
        funds.append(fund)

        # which watchlist stocks this fund holds (any size), and the cross-fund popularity count
        by_company: Counter[str] = Counter()
        for h in latest.holdings.values():
            by_company[h.name.split(" (")[0]] += h.value
        change_kind = {c.name.split(" (")[0]: c.kind for c in changes}
        for company, value in by_company.items():
            t = ticker_for(company)
            if t:
                holders_by_ticker.setdefault(t, []).append({
                    "fund": key, "name": name, "who": who, "value": num(value, 0),
                    "weight": num(value / total), "period": latest.period,
                    "change": change_kind.get(company)})
            if not stale and value / total >= 0.01:
                popular[company] += 1
                popular_owners.setdefault(company, []).append(key)
                popular_ticker[company] = t

    pop = [{"name": c, "ticker": popular_ticker[c], "count": n, "funds": popular_owners[c]}
           for c, n in popular.most_common(30) if n >= 2]
    return {"funds": funds, "popular": pop, "holders_by_ticker": holders_by_ticker}


# ---------- main ----------

def alert_feed(stocks: list[dict], days: int = FEED_DAYS) -> list[dict]:
    """Every stock's alert events from the last `days` trading days in one newest-first list."""
    dates = sorted({h["date"] for s in stocks for h in s.get("signal_history", [])})
    if not dates:
        return []
    cutoff = dates[-days] if len(dates) >= days else dates[0]
    feed = [{**e, "ticker": s["ticker"], "company": s["sheet"]["company"], "category": s["sheet"]["category"]}
            for s in stocks for e in s.get("alerts", []) if e["date"] >= cutoff]
    order = {"critical": 0, "serious": 1, "warning": 2, "good": 3}
    feed.sort(key=lambda e: (e["date"], -order.get(e["severity"], 4)), reverse=True)
    return feed


def build(only: list[str] | None = None, with_funds: bool = True, workers: int = 4, with_extra: bool = True,
          use_sheet: bool = True, with_congress: bool = False) -> int:
    rows, list_source = load_research_list(use_sheet)
    if only:
        wanted = {t.upper() for t in only}
        rows = [r for r in rows if r["ticker"] in wanted]
    (OUT / "stocks").mkdir(parents=True, exist_ok=True)

    print("Benchmarks...")
    lost = yfdata.lost_days()
    if lost:
        print(f"Yahoo's daily prices leave out {', '.join(sorted(lost))}: using its hourly prices for those days.")
    market = yfdata.fetch_prices("SPY", "5y", lost)
    bench, bench_history = [], {}
    for t, label in BENCHMARKS.items():
        p = market if t == "SPY" else yfdata.fetch_prices(t, "5y", lost)
        bench.append({"ticker": t, "name": label, "price": num(p.iloc[-1], 2),
                      "change_1d": pct_change(p, 1), "change_ytd": ytd_change(p), "change_1y": pct_change(p, 252),
                      "spark": [num(v, 2) for v in p.values[-63:]]})
        bench_history[t] = {"name": label, "dates": [d.strftime("%Y-%m-%d") for d in p.index],
                            "close": [num(v, 2) for v in p.values]}
    (OUT / "stocks").mkdir(parents=True, exist_ok=True)
    with open(OUT / "benchmarks.json", "w") as fh:     # used by the paper portfolio
        json.dump(bench_history, fh, separators=(",", ":"))

    print(f"Analysing {len(rows)} stocks...")
    stocks, errors, ended = {}, [], []

    def work(r):
        try:
            return r["ticker"], analyse_stock(r, market, lost), None
        except Ended as e:
            ended.append({"ticker": r["ticker"], "name": r["company"], "kind": "stock"})
            return r["ticker"], None, str(e)
        except Exception as e:
            return r["ticker"], None, str(e)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        for i, (t, s, err) in enumerate(pool.map(work, rows), 1):
            if s:
                stocks[t] = s
            else:
                errors.append({"ticker": t, "error": err})
                print(f"  {t}: skipped ({err})", file=sys.stderr)
            if i % 10 == 0:
                print(f"  {i}/{len(rows)}")

    grades = ratings.grade_universe({t: grade_inputs(s) for t, s in stocks.items()},
                                    groups={t: s["profile"]["yahoo_sector"] for t, s in stocks.items()})
    for t, s in stocks.items():
        s["grades"] = grades[t]

    funds = {"funds": [], "popular": [], "holders_by_ticker": {}}
    if with_funds:
        print("Famous funds (SEC 13F)...")
        universe = {t: name_key(s["profile"]["name"]) for t, s in stocks.items()}
        funds = build_funds(universe)
    for t, s in stocks.items():
        s["famous_funds"] = sorted(funds["holders_by_ticker"].get(t, []), key=lambda h: -(h["weight"] or 0))

    ranked = sorted(stocks.values(), key=lambda s: -(s["grades"]["quant"] or 0))
    for rank, s in enumerate(ranked, 1):
        s["grades"]["rank"] = rank
        s["grades"]["out_of"] = len(ranked)
        with open(OUT / "stocks" / f"{s['ticker']}.json", "w") as fh:
            json.dump(s, fh, separators=(",", ":"))

    extra, extra_errors = [], []
    if with_extra:
        todo = load_extra(skip=set(stocks) | set(BENCHMARKS))
        todo += [r for r in ended if r["ticker"] not in {x["ticker"] for x in todo}]
        print(f"Price history for {len(todo)} extra tickers...")
        extra, extra_errors = build_extra_prices(todo, workers, lost, market.index[-1])

    as_of = str(market.index[-1].date())
    summary = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "as_of": as_of,
        "list_source": list_source,
        "benchmarks": bench,
        "categories": list(dict.fromkeys(r["category"] for r in rows)),
        "stocks": [summary_row(s) for s in ranked],
        "alerts": alert_feed(ranked),
        "extra": sorted(extra, key=lambda e: e["ticker"]),
        "errors": errors,
    }
    with open(OUT / "summary.json", "w") as fh:
        json.dump(summary, fh, separators=(",", ":"))
    if with_funds:
        with open(OUT / "funds.json", "w") as fh:
            json.dump({"generated": summary["generated"], "funds": funds["funds"], "popular": funds["popular"]},
                      fh, separators=(",", ":"))
    if with_funds:
        try:   # the weekly fund ranking must never break the rest of the site
            topfunds.build(OUT, datetime.now(timezone.utc).date(),   # the week is the calendar week, not the last close
                          
                           {s["ticker"]: s["profile"]["name"] for s in ranked}, f"{SITE_URL}/data/topfunds.json")
        except Exception as e:
            print(f"Top funds skipped: {e}", file=sys.stderr)
    if with_congress:
        try:   # nor must the Congress trades
            congress.build(extra_names=[(s["profile"]["name"], s["ticker"]) for s in ranked if s["profile"].get("name")])
            congress.split(OUT)
        except Exception as e:
            print(f"Congress trades skipped: {e}", file=sys.stderr)
    print(f"Done: {len(stocks)} stocks, {len(errors)} skipped, {len(extra)} extra tickers "
          f"({len(extra_errors)} skipped), data as of {as_of}.")
    return 0 if stocks else 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", nargs="+", help="build just these tickers (for testing)")
    ap.add_argument("--no-funds", action="store_true", help="skip SEC 13F fund downloads")
    ap.add_argument("--no-extra", action="store_true", help="skip the extra price-only tickers")
    ap.add_argument("--no-sheet", action="store_true", help="use data/watchlist.csv instead of the Google Sheet")
    ap.add_argument("--no-congress", action="store_true", help="skip the Congress trades")
    ap.add_argument("--workers", type=int, default=4)
    args = ap.parse_args(argv)
    return build(args.only, not args.no_funds, args.workers, with_extra=not (args.no_extra or args.only),
                 use_sheet=not args.no_sheet, with_congress=not (args.no_congress or args.only))


if __name__ == "__main__":
    raise SystemExit(main())
