"""Factor grades (A+ to F) and an overall 1-5 quant score, in the style of
Seeking Alpha's quant ratings and Simply Wall St's snowflake.

Each stock is graded *relative to the rest of the watchlist*: for every metric we take its
percentile rank across all stocks that report it, average the ranks inside each factor, and
turn that into a letter. Pure functions, no network. Educational, not financial advice.
"""

from __future__ import annotations

import math
from statistics import mean

# factor -> [(metric key, higher_is_better)]
FACTORS: dict[str, list[tuple[str, bool]]] = {
    "value": [
        ("forward_pe", False),
        ("price_to_sales", False),
        ("peg", False),
        ("analyst_upside", True),
    ],
    "growth": [
        ("revenue_growth", True),
        ("earnings_growth", True),
        ("projected_growth", True),       # from the research sheet
    ],
    "profitability": [
        ("gross_margin", True),
        ("operating_margin", True),
        ("profit_margin", True),
        ("roe", True),
        ("fcf_margin", True),
    ],
    "momentum": [
        ("change_3m", True),
        ("change_6m", True),
        ("change_1y", True),
        ("vs_sma200", True),
    ],
    "revisions": [                        # are analysts raising or cutting next year's EPS estimate?
        ("eps_rev_30d", True),
        ("eps_rev_90d", True),
        ("eps_rev_breadth", True),        # (raised - cut) / (raised + cut), last 30 days
    ],
    "safety": [
        ("risk_score", False),            # 1-10 from stock_risk.scoring
        ("debt_to_equity", False),
        ("short_pct_float", False),       # share of the float sold short
    ],
}

# How much each factor counts toward the overall score.
WEIGHTS = {"value": 0.15, "growth": 0.20, "profitability": 0.20, "momentum": 0.15, "revisions": 0.15, "safety": 0.15}

GRADES = [(92, "A+"), (85, "A"), (78, "A-"), (70, "B+"), (62, "B"), (55, "B-"),
          (47, "C+"), (40, "C"), (33, "C-"), (25, "D+"), (17, "D"), (10, "D-"), (0, "F")]

LABELS = [(4.5, "Top rated"), (3.5, "Above average"), (2.5, "Average"),
          (1.5, "Below average"), (0.0, "Bottom")]


def _ok(x) -> bool:
    return x is not None and isinstance(x, (int, float)) and not math.isnan(x) and not math.isinf(x)


def _usable(key: str, v) -> bool:
    """Valuation ratios are meaningless when negative (losses), so treat them as missing."""
    if not _ok(v):
        return False
    if key in ("forward_pe", "peg", "price_to_sales") and v <= 0:
        return False
    return True


def percentile_ranks(values: dict[str, float], higher_is_better: bool) -> dict[str, float]:
    """0-100 rank for each key (100 = best). Ties share the average rank."""
    items = sorted(values.items(), key=lambda kv: kv[1], reverse=not higher_is_better)
    n = len(items)
    if n == 0:
        return {}
    if n == 1:
        return {items[0][0]: 50.0}
    out: dict[str, float] = {}
    i = 0
    while i < n:
        j = i
        while j + 1 < n and items[j + 1][1] == items[i][1]:
            j += 1
        rank = (i + j) / 2 / (n - 1) * 100     # 0 = worst, 100 = best
        for k in range(i, j + 1):
            out[items[k][0]] = rank
        i = j + 1
    return out


def letter(score: float | None) -> str | None:
    if score is None:
        return None
    for floor, g in GRADES:
        if score >= floor:
            return g
    return "F"


def label(quant: float | None) -> str | None:
    if quant is None:
        return None
    for floor, name in LABELS:
        if quant >= floor:
            return name
    return LABELS[-1][1]


def grade_universe(metrics_by_ticker: dict[str, dict[str, float | None]]) -> dict[str, dict]:
    """Grade every ticker. Returns {ticker: {"factors": {name: {"score", "grade"}}, "quant", "label"}}."""
    metric_ranks: dict[str, dict[str, float]] = {}
    for factor_metrics in FACTORS.values():
        for key, higher in factor_metrics:
            vals = {t: m[key] for t, m in metrics_by_ticker.items() if _usable(key, m.get(key))}
            metric_ranks[key] = percentile_ranks(vals, higher)

    out: dict[str, dict] = {}
    for t in metrics_by_ticker:
        factors = {}
        for name, factor_metrics in FACTORS.items():
            ranks = [metric_ranks[k][t] for k, _ in factor_metrics if t in metric_ranks[k]]
            score = round(mean(ranks), 1) if ranks else None
            factors[name] = {"score": score, "grade": letter(score), "metrics_used": len(ranks)}
        scored = {n: f["score"] for n, f in factors.items() if f["score"] is not None}
        if len(scored) >= 3:
            w = sum(WEIGHTS[n] for n in scored)
            pct = sum(scored[n] * WEIGHTS[n] for n in scored) / w      # 0-100
            quant = round(1 + 4 * pct / 100, 2)                        # 1.00-5.00
        else:
            quant = None
        out[t] = {"factors": factors, "quant": quant, "label": label(quant)}
    return out
