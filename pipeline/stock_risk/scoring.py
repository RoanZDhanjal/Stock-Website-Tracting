"""Turn metrics into a 1-10 risk score and a verdict for a given risk tolerance."""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from . import metrics

# Each factor: (x points, risk points 0-10, weight). Values between points are interpolated;
# values beyond the ends are clamped. Edit these to change how strict the scoring is.
FACTORS = {
    "volatility":     ([0.10, 0.15, 0.25, 0.35, 0.50, 0.70], [1, 2, 4, 6, 8, 10], 0.25),
    "max_drawdown":   ([0.10, 0.20, 0.35, 0.50, 0.70],       [1, 3, 5, 7, 10],    0.20),
    "beta":           ([0.5, 0.8, 1.0, 1.3, 1.8, 2.5],       [1, 2.5, 4, 6, 8, 10], 0.15),
    "sharpe":         ([-0.5, 0.0, 0.5, 1.0, 1.5],           [10, 7, 5, 3, 1],    0.15),
    "debt_to_equity": ([0.3, 1.0, 2.0, 4.0],                 [1, 3, 6, 9],        0.10),
    "pe_ratio":       ([10, 20, 35, 60, 100],                [2, 3, 5, 7, 9],     0.05),
    "profit_margin":  ([-0.20, 0.0, 0.10, 0.25],             [10, 7, 4, 2],       0.05),
    "revenue_growth": ([-0.20, 0.0, 0.10, 0.30],             [9, 6, 4, 3],        0.05),
}

# Highest overall score each tolerance is comfortable with.
TOLERANCE = {"low": 3.5, "medium": 6.0, "high": 10.0}


@dataclass
class Fundamentals:
    name: str = ""
    sector: str = ""
    pe_ratio: float | None = None
    debt_to_equity: float | None = None     # ratio, e.g. 1.5 (not percent)
    profit_margin: float | None = None      # fraction, e.g. 0.25
    revenue_growth: float | None = None     # fraction, e.g. 0.08
    market_cap: float | None = None


@dataclass
class Report:
    ticker: str
    fundamentals: Fundamentals
    values: dict[str, float]                # raw metric values
    points: dict[str, float]                # 0-10 risk points per factor
    score: float                            # weighted 1-10
    annual_return: float
    flags: list[str] = field(default_factory=list)

    @property
    def level(self) -> str:
        return "Low" if self.score <= TOLERANCE["low"] else "Medium" if self.score <= TOLERANCE["medium"] else "High"

    def verdict(self, tolerance: str) -> str:
        limit = TOLERANCE[tolerance]
        if self.score > limit:
            return f"TOO RISKY for a {tolerance.upper()}-risk investor"
        if tolerance == "high" and self.score <= TOLERANCE["low"]:
            return "FITS, though it's more conservative than you need"
        return f"FITS a {tolerance.upper()}-risk investor"


def _ok(x) -> bool:
    return x is not None and not (isinstance(x, float) and math.isnan(x))


def score(ticker: str, prices: pd.Series, market_prices: pd.Series,
          fundamentals: Fundamentals | None = None) -> Report:
    f = fundamentals or Fundamentals()
    values = {
        "volatility": metrics.annual_volatility(prices),
        "max_drawdown": metrics.max_drawdown(prices),
        "beta": metrics.beta(prices, market_prices),
        "sharpe": metrics.sharpe_ratio(prices),
        "debt_to_equity": f.debt_to_equity,
        "pe_ratio": f.pe_ratio,
        "profit_margin": f.profit_margin,
        "revenue_growth": f.revenue_growth,
    }

    points: dict[str, float] = {}
    flags: list[str] = []
    for name, (xs, ys, _w) in FACTORS.items():
        v = values[name]
        if not _ok(v):
            continue
        if name == "max_drawdown":
            v = abs(v)
        if name == "beta":
            v = abs(v)
        if name == "pe_ratio" and v <= 0:
            points[name] = 8.0          # negative earnings
            flags.append("Company is currently losing money (negative P/E).")
            continue
        points[name] = float(np.interp(v, xs, ys))

    total_w = sum(FACTORS[n][2] for n in points)
    overall = sum(points[n] * FACTORS[n][2] for n in points) / total_w if total_w else float("nan")
    # Don't let calm fundamentals average away an extreme price history: a stock that swings
    # wildly or has crashed is risky no matter what else looks fine.
    worst_price_risk = max(points.get("volatility", 0), points.get("max_drawdown", 0))
    overall = max(overall, worst_price_risk - 2.5)
    overall = min(10.0, max(1.0, overall))

    if _ok(values["sharpe"]) and values["sharpe"] < 0:
        flags.append("Returns have been below cash/T-bills over this period.")
    if _ok(values["max_drawdown"]) and values["max_drawdown"] < -0.5:
        flags.append("Has lost more than half its value at some point.")
    if not any(_ok(values[k]) for k in ("pe_ratio", "debt_to_equity", "profit_margin")):
        flags.append("No company fundamentals available (ETF or missing data) - price-based score only.")

    return Report(ticker.upper(), f, values, points, round(overall, 1),
                  metrics.annual_return(prices), flags)
