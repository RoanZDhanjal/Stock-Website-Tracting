"""Look at freshly built data before it is published, and stop if it looks wrong.

    python -m pipeline.check            # exits with an error when the stock data must not be published

Compares site/data with what the live site shows now. Trouble in the stock data stops the deploy: visitors keep
the last good version, and GitHub emails the owner about the failed run. Trouble in a side file (Congress trades,
funds) only puts that file's live copy back, so it can't hold up the prices.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.request
from datetime import date, timedelta
from pathlib import Path
from statistics import median

from . import congress
from .build import OUT, SITE_URL

FILLED = ("price", "change_1d", "market_cap", "forward_pe", "revenue_growth", "analyst_upside", "risk_score", "signal", "quant")


def share(stocks: list[dict], key: str) -> float:
    return sum(s.get(key) is not None for s in stocks) / len(stocks) if stocks else 0


def stock_problems(new: dict, old: dict | None, today: date) -> list[str]:
    """What is wrong with a new summary.json, given the one now published (None on a first build)."""
    out = []
    stocks = new.get("stocks") or []
    if not stocks:
        return ["no stocks at all"]
    if len(new.get("benchmarks") or []) < 4 or any(not b.get("price") for b in new["benchmarks"]):
        out.append("a market index has no price")
    age = (today - date.fromisoformat(new["as_of"])).days
    if age > 5:
        out.append(f"prices are {age} days old")
    moved = [s["ticker"] for s in stocks if abs(s.get("change_1d") or 0) > 0.4]
    if len(moved) > max(3, 0.05 * len(stocks)):
        out.append(f"{len(moved)} stocks moved over 40% in a day: {', '.join(moved[:8])}")
    if share(stocks, "price") < 1:
        out.append("some stocks have no price")
    if not old or not old.get("stocks"):
        return out
    was = {s["ticker"]: s for s in old["stocks"]}
    if new["as_of"] < old["as_of"]:
        out.append(f"prices are from {new['as_of']}, older than the published {old['as_of']}")
    kept = sum(s["ticker"] in was for s in stocks) / len(was)
    if kept < 0.9:
        out.append(f"only {kept:.0%} of the published stocks are still there")
    ratios = [s["price"] / was[s["ticker"]]["price"] for s in stocks if s.get("price") and (was.get(s["ticker"]) or {}).get("price")]
    if ratios and not 0.7 < median(ratios) < 1.4:
        out.append(f"prices are typically {median(ratios):.2f} times the published ones")
    stale = [s["ticker"] for s in stocks if (s.get("facts_date") or "9") < str(today - timedelta(days=10))]
    if len(stale) > 0.2 * len(stocks):
        out.append(f"Yahoo has given no new company facts for {len(stale)} stocks in over 10 days")
    for key in FILLED:
        before, now = share(old["stocks"], key), share(stocks, key)
        if now < before - 0.2:
            out.append(f"'{key}' is filled in for {now:.0%} of stocks, down from {before:.0%}")
    return out


def _count(name: str, d: dict) -> int:
    return len(d.get({"congress.json": "trades", "funds.json": "funds", "topfunds.json": "ranked"}[name]) or [])


def side_problem(name: str, new: dict | None, old: dict | None) -> str | None:
    """What is wrong with one of the side files, if anything."""
    if not new or not _count(name, new):
        return "missing or empty"
    if old and _count(name, new) < 0.6 * _count(name, old):
        return f"only {_count(name, new)} entries, down from {_count(name, old)}"
    if name == "congress.json":
        priced = lambda d: sum(t.get("r") is not None for t in d["trades"]) / len(d["trades"])
        if old and _count(name, old) and priced(new) < priced(old) - 0.3:
            return f"returns on {priced(new):.0%} of trades, down from {priced(old):.0%}"
    return None


def live(name: str) -> bytes | None:
    try:
        req = urllib.request.Request(f"{SITE_URL}/data/{name}", headers={"User-Agent": "StockScope-build"})
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.read()
    except OSError:
        return None


def _load(raw: bytes | None) -> dict | None:
    try:
        return json.loads(raw) if raw else None
    except ValueError:
        return None


def main(out: Path = OUT) -> int:
    note = "::error::" if os.environ.get("GITHUB_ACTIONS") else "PROBLEM: "
    for name in ("congress.json", "funds.json", "topfunds.json"):
        path, raw = out / name, live(name)
        why = side_problem(name, _load(path.read_bytes()) if path.exists() else None, _load(raw))
        if why and _load(raw):
            path.write_bytes(raw)
            if name == "congress.json":
                congress.split(out)
            print(f"{note.replace('error', 'warning')}{name}: {why}. Kept the published copy.")
        elif why:
            print(f"{note.replace('error', 'warning')}{name}: {why}, and there's no published copy.")
    path = out / "summary.json"
    problems = stock_problems(_load(path.read_bytes()) or {}, _load(live("summary.json")), date.today()) if path.exists() \
        else ["summary.json was not built"]
    for p in problems:
        print(f"{note}Not published: {p}")
    if not problems:
        print("Data check passed.")
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
