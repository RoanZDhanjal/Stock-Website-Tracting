"""Signal history and alert events, rebuilt from price history (no stored state needed).

The timing signal depends only on prices, so the signal on any past day can be recomputed by
running the same rules on prices up to that day. Comparing consecutive days gives the alerts.
Pure functions, no network. Educational, not financial advice.
"""

from __future__ import annotations

import math

import pandas as pd

from .stock_risk import timing

BIG_MOVE = 0.05          # a 1-day move this large (either way) is an alert
RSI_HIGH, RSI_LOW = 70, 30


def _ok(x) -> bool:
    return x is not None and not (isinstance(x, float) and math.isnan(x))


def signal_history(prices: pd.Series, days: int = 30) -> list[dict]:
    """The timing signal at each of the last `days` closes, oldest first."""
    out = []
    n = len(prices)
    for i in range(max(209, n - days), n):
        s = timing.current_signals(prices.iloc[: i + 1])
        out.append({"date": prices.index[i].strftime("%Y-%m-%d"), "action": s.action, "trend": s.trend,
                    "rsi": round(s.rsi, 1), "price": round(s.price, 2),
                    "sma50": round(s.sma50, 2), "sma200": round(s.sma200, 2)})
    return out


def _severity(action: str) -> str:
    """Same status colours the site uses for each signal."""
    if action.startswith("BUY"):
        return "good"
    if action.startswith("AVOID"):
        return "critical"
    if "BREAKING" in action or action.startswith("HOLD"):
        return "serious"
    return "warning"


def events(prices: pd.Series, hist: list[dict]) -> list[dict]:
    """Alert events over the period covered by `hist` (newest first)."""
    out = []
    closes = prices.values
    start = len(prices) - len(hist)          # hist covers the last len(hist) closes
    for k, (prev, cur) in enumerate(zip(hist, hist[1:]), 1):
        d, i = cur["date"], start + k

        def add(kind, severity, title, detail, **extra):
            out.append({"date": d, "type": kind, "severity": severity, "title": title, "detail": detail, **extra})

        if cur["action"] != prev["action"]:
            add("signal", _severity(cur["action"]), f"Signal: {prev['action']} → {cur['action']}",
                f"Trend {cur['trend'].lower()}, RSI {cur['rsi']:.0f}, price ${cur['price']:,.2f}.",
                old=prev["action"], new=cur["action"])
        if prev["sma50"] <= prev["sma200"] and cur["sma50"] > cur["sma200"]:
            add("cross", "good", "Golden cross", "The 50-day average moved above the 200-day average.")
        elif prev["sma50"] >= prev["sma200"] and cur["sma50"] < cur["sma200"]:
            add("cross", "critical", "Death cross", "The 50-day average fell below the 200-day average.")
        if prev["price"] <= prev["sma200"] and cur["price"] > cur["sma200"]:
            add("cross", "good", "Back above the 200-day average", f"Closed at ${cur['price']:,.2f} vs ${cur['sma200']:,.2f}.")
        elif prev["price"] >= prev["sma200"] and cur["price"] < cur["sma200"]:
            add("cross", "serious", "Fell below the 200-day average", f"Closed at ${cur['price']:,.2f} vs ${cur['sma200']:,.2f}.")
        if prev["rsi"] < RSI_HIGH <= cur["rsi"]:
            add("rsi", "warning", "Overbought (RSI above 70)", f"RSI {cur['rsi']:.0f}: it has run up fast; chasing it is risky.")
        elif prev["rsi"] > RSI_LOW >= cur["rsi"]:
            dip = " In an uptrend this can be a dip worth watching." if cur["trend"] == "UP" else ""
            add("rsi", "warning", "Oversold (RSI below 30)", f"RSI {cur['rsi']:.0f}.{dip}")

        move = closes[i] / closes[i - 1] - 1
        if abs(move) >= BIG_MOVE:
            add("move", "good" if move > 0 else "critical", f"{'Jumped' if move > 0 else 'Dropped'} {abs(move):.1%} in a day",
                f"Closed at ${closes[i]:,.2f}.")
        if i >= 252 and closes[i] > closes[i - 252:i].max():
            add("high", "good", "New 52-week high", f"Closed at ${closes[i]:,.2f}.")
    return sorted(out, key=lambda e: e["date"], reverse=True)


def insider_events(insiders: dict, since: str) -> list[dict]:
    """Open-market insider purchases on or after `since` (YYYY-MM-DD)."""
    out = []
    for t in insiders.get("recent", []):
        if t["kind"] == "Buy" and t["date"] >= since:
            value = f"${t['value']:,.0f}" if _ok(t.get("value")) else "an undisclosed amount"
            out.append({"date": t["date"], "type": "insider", "severity": "good", "title": "Insider bought shares",
                        "detail": f"{t['insider']} ({t['position'] or 'insider'}) bought {value} on the open market."})
    return out
