"""Fetch prices and fundamentals from Yahoo Finance via the free yfinance library."""

from __future__ import annotations

import sys
from datetime import datetime, time
from zoneinfo import ZoneInfo

import pandas as pd

from .scoring import Fundamentals

NY = ZoneInfo("America/New_York")
CLOSED = time(16, 10)       # New York time by which the day's closing prices are in


COLUMNS = ["Open", "High", "Low", "Close", "Volume"]


def _candles(ticker: str, **kw) -> pd.DataFrame:
    import yfinance as yf
    return yf.Ticker(ticker).history(auto_adjust=True, **kw)


def finished(hist: pd.DataFrame, now: datetime | None = None) -> pd.DataFrame:
    """Without today's candle while the market is still open: it isn't a close yet."""
    now = now or datetime.now(NY)
    today = pd.Timestamp(now.date())
    return hist[hist.index.normalize() < today] if now.time() < CLOSED else hist


def from_hours(hours: pd.DataFrame, days: set[str]) -> pd.DataFrame:
    """Daily candles for `days` made from hourly ones."""
    hours = hours[[d.strftime("%Y-%m-%d") in days for d in hours.index]].dropna(subset=["Close"])
    if hours.empty:
        return pd.DataFrame(columns=COLUMNS)
    return hours.groupby(hours.index.normalize().tz_localize(None)).agg(
        {"Open": "first", "High": "max", "Low": "min", "Close": "last", "Volume": "sum"})


def fill(hist: pd.DataFrame, hours: pd.DataFrame, days: set[str]) -> pd.DataFrame:
    """`hist` with its missing `days` made from hourly candles, on the same dividend-adjusted scale."""
    made = from_hours(hours, days - set(hist.index.strftime("%Y-%m-%d")))
    for day, row in made.iterrows():
        before = hist.index[hist.index < day]
        same = from_hours(hours, {before[-1].strftime("%Y-%m-%d")}) if len(before) else made[:0]
        k = hist["Close"][before[-1]] / same["Close"].iloc[0] if len(same) else 1
        made.loc[day, COLUMNS[:4]] = row[COLUMNS[:4]] * (k if 0.9 < k < 1.1 else 1)
    return pd.concat([hist, made]).sort_index() if len(made) else hist


def lost_days(ticker: str = "SPY") -> set[str]:
    """Trading days of the last month that Yahoo's daily prices leave out but its hourly prices have.
    It happens: every stock lost 22 December 2026, which made the next day's change cover two days."""
    daily, hours = _candles(ticker, period="1mo"), _candles(ticker, period="1mo", interval="60m")
    if daily.empty or hours.empty:
        return set()
    hours = hours[hours.index.normalize() < pd.Timestamp(datetime.now(NY).date(), tz=hours.index.tz)]
    bars = hours["Close"].dropna().groupby(hours.index.strftime("%Y-%m-%d")).size()
    return {d for d, n in bars.items() if n >= 3 and d > daily.index[0].strftime("%Y-%m-%d")} \
        - set(daily["Close"].dropna().index.strftime("%Y-%m-%d"))


def fetch_history(ticker: str, period: str = "5y", lost: set[str] = frozenset()) -> pd.DataFrame:
    """Daily Open, High, Low, Close (split- and dividend-adjusted) and Volume, up to the last close.
    `lost`: days to fill from hourly prices when the daily ones leave them out."""
    hist = _candles(ticker, period=period)
    if hist.empty:
        raise ValueError(f"No price data for {ticker!r} - check the ticker symbol.")
    hist = hist[COLUMNS].dropna(subset=["Close"]).copy()
    hist.index = hist.index.tz_localize(None)
    if lost - set(hist.index.strftime("%Y-%m-%d")):
        try:
            hist = fill(hist, _candles(ticker, period="1mo", interval="60m"), lost)
        except Exception as e:      # the gap stays
            print(f"  {ticker}: could not fill missing days ({e})", file=sys.stderr)
    hist = finished(hist)
    if hist.empty:
        raise ValueError(f"No closing price for {ticker!r} yet.")
    return hist


def fetch_prices(ticker: str, period: str = "5y", lost: set[str] = frozenset()) -> pd.Series:
    return fetch_history(ticker, period, lost)["Close"]


def fetch_fundamentals(ticker: str) -> Fundamentals:
    import yfinance as yf

    try:
        info = yf.Ticker(ticker).info or {}
    except Exception:
        info = {}
    de = info.get("debtToEquity")
    return Fundamentals(
        name=info.get("longName") or info.get("shortName") or ticker.upper(),
        sector=info.get("sector") or info.get("quoteType", ""),
        pe_ratio=info.get("trailingPE"),
        debt_to_equity=de / 100 if de is not None else None,   # Yahoo reports a percent
        profit_margin=info.get("profitMargins"),
        revenue_growth=info.get("revenueGrowth"),
        market_cap=info.get("marketCap"),
    )
