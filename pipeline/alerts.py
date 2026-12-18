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


ESTIMATE_MOVE = 0.02        # alert when next year's EPS estimate moves 2%+ in a week (5%+ is a big one)
ESTIMATE_KEEP_DAYS = 30     # estimate alerts carried over from earlier builds
ESTIMATE_TYPES = ("estimate", "estimate_up")   # cut, raise


def _days(a: str, b: str) -> int:
    from datetime import date
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def estimate_events(f: dict, as_of: str, previous: list[dict], threshold: float = ESTIMATE_MOVE) -> list[dict]:
    """"Earnings estimate down / up" alerts: analysts' average EPS estimate moved over the past week.

    Yahoo only gives today's estimate and what it was 7/30/60/90 days ago, so a change can't be dated
    from history the way price alerts are. Instead each build raises an alert when the estimate is down
    (type "estimate") or up (type "estimate_up") `threshold` or more over the past week, and keeps the
    estimate alerts raised on earlier days (passed in as `previous`, read from the site's last published
    data). A new alert is skipped if one in the same direction was raised in the previous 6 days, so one
    change doesn't repeat all week.
    """
    kept = [e for e in previous if e.get("type") in ESTIMATE_TYPES and e.get("date")
            and 0 < _days(e["date"], as_of) <= ESTIMATE_KEEP_DAYS]
    week = f.get("eps_rev_7d")
    if not _ok(week) or abs(week) < threshold:
        return kept
    cut = week < 0
    kind = "estimate" if cut else "estimate_up"
    if any(e["type"] == kind and _days(e["date"], as_of) < 7 for e in kept):
        return kept
    est, before, period = f.get("eps_estimate"), f.get("eps_estimate_7d"), f.get("eps_period") or "next fiscal year"

    def money(v):
        return f"-${abs(v):,.2f}" if v < 0 else f"${v:,.2f}"
    amount = money(est) if _ok(est) else "n/a"
    if _ok(est) and _ok(before):
        amount = f"{money(est)} from {money(before)}"
    if _ok(est) and est < 0:
        amount += " (a loss)"
    who = ""
    down, up = f.get("eps_down_7d"), f.get("eps_up_7d")
    if _ok(down) and _ok(up):
        who = f" Analysts revising this week: {int(down)} down, {int(up)} up."
        if cut and not down:
            who += " With no reported cuts, an analyst with a high estimate may have dropped coverage."
        elif not cut and not up:
            who += " With no reported raises, an analyst with a low estimate may have dropped coverage."
    big = abs(week) >= 0.05
    kept.insert(0, {"date": as_of, "type": kind,
                    "severity": ("critical" if big else "serious") if cut else "good",
                    "title": f"Earnings estimate {'down' if cut else 'up'} {abs(week) * 100:.1f}%",
                    "detail": f"The average analyst EPS estimate for {period} {'fell' if cut else 'rose'} to {amount} "
                              f"over the past week.{who}",
                    "change": round(week, 4)})
    return kept
