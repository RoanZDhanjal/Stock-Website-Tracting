"""Fetch prices and fundamentals from Yahoo Finance via the free yfinance library."""

from __future__ import annotations

import pandas as pd

from .scoring import Fundamentals


def fetch_prices(ticker: str, period: str = "5y") -> pd.Series:
    import yfinance as yf

    hist = yf.Ticker(ticker).history(period=period, auto_adjust=True)
    if hist.empty:
        raise ValueError(f"No price data for {ticker!r} - check the ticker symbol.")
    prices = hist["Close"]
    prices.index = prices.index.tz_localize(None)
    return prices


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
