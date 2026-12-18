"""Risk metrics computed from daily closing prices. Pure functions, no network."""

from __future__ import annotations

import numpy as np
import pandas as pd

TRADING_DAYS = 252


def daily_returns(prices: pd.Series) -> pd.Series:
    return prices.pct_change().dropna()


def annual_volatility(prices: pd.Series) -> float:
    """Annualized standard deviation of daily returns (0.25 = 25%)."""
    return float(daily_returns(prices).std() * np.sqrt(TRADING_DAYS))


def max_drawdown(prices: pd.Series) -> float:
    """Worst peak-to-trough fall, as a negative fraction (-0.31 = -31%)."""
    running_peak = prices.cummax()
    return float((prices / running_peak - 1).min())


def beta(prices: pd.Series, market_prices: pd.Series) -> float:
    """How much the stock moves per 1% move in the market."""
    joined = pd.concat([daily_returns(prices), daily_returns(market_prices)], axis=1, join="inner").dropna()
    if len(joined) < 20:
        return float("nan")
    stock, market = joined.iloc[:, 0], joined.iloc[:, 1]
    var = market.var()
    return float(stock.cov(market) / var) if var > 0 else float("nan")


def annual_return(prices: pd.Series) -> float:
    """Compound annual growth rate over the series."""
    years = (len(prices) - 1) / TRADING_DAYS
    if years <= 0 or prices.iloc[0] <= 0:
        return float("nan")
    return float((prices.iloc[-1] / prices.iloc[0]) ** (1 / years) - 1)


def sharpe_ratio(prices: pd.Series, risk_free_rate: float = 0.04) -> float:
    """Excess return per unit of volatility. >1 is good, <0 means cash did better."""
    vol = annual_volatility(prices)
    if not vol or np.isnan(vol):
        return float("nan")
    return float((annual_return(prices) - risk_free_rate) / vol)
