"""Prices for many stocks at once, from the small endpoint behind Yahoo's own list pages.

    python -m pipeline.quotes out/quotes.json          # daytime prices; does nothing while the market is shut
    python -m pipeline.quotes out/quotes.json --now    # whatever the time

One request covers 20 stocks, so 1,500 take about 75 requests, where asking stock by stock gets
refused for asking too often. .github/workflows/quotes.yml runs this every 15 minutes in market hours and puts
the file on the repository's "quotes" branch, where the site's pages pick it up (site/js/live.js). Grades and
timing signals are not touched: they come from the daily build and use closing prices."""

import argparse
import csv
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time as clock, timedelta
from pathlib import Path
from statistics import median
from zoneinfo import ZoneInfo

HOSTS = ("https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com")
BATCH = 20                      # it refuses more
NY = ZoneInfo("America/New_York")
SITE_URL = os.environ.get("STOCKSCOPE_SITE_URL", "https://roanzdhanjal.github.io/Stock-Website-Tracting").rstrip("/")
WATCHLIST = Path(__file__).resolve().parent.parent / "data" / "watchlist.csv"
INDEX_FUNDS = ["SPY", "QQQ", "DIA", "IWM"]


def spark(symbols: list[str], interval: str, span: str, tries: int = 4) -> dict[str, dict]:
    """{symbol: Yahoo's answer} for up to BATCH symbols; those it doesn't know are left out."""
    q = urllib.parse.urlencode({"symbols": ",".join(symbols), "interval": interval, "range": span})
    for k in range(tries):
        req = urllib.request.Request(f"{HOSTS[k % 2]}/v8/finance/spark?{q}", headers={"User-Agent": "Mozilla/5.0"})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return {s: v for s, v in json.load(r).items() if isinstance(v, dict) and v.get("timestamp")}
        except (OSError, ValueError) as e:
            if k == tries - 1 or (isinstance(e, urllib.error.HTTPError) and e.code in (400, 404)):
                print(f"  quotes: {symbols[0]}..{symbols[-1]}: {e}", file=sys.stderr)
                return {}
            time.sleep(2 * 2 ** k)
    return {}


def many(symbols: list[str], interval: str, span: str, workers: int = 3) -> dict[str, dict]:
    groups = [symbols[i:i + BATCH] for i in range(0, len(symbols), BATCH)]
    out: dict[str, dict] = {}
    with ThreadPoolExecutor(max_workers=workers) as ex:
        for got in ex.map(lambda g: spark(g, interval, span), groups):
            out.update(got)
    return out


def _series(v: dict) -> list[tuple[datetime, float]]:
    return [(datetime.fromtimestamp(t, NY), p) for t, p in zip(v["timestamp"], v.get("close") or []) if p]


def daily_closes(symbols: list[str], span: str = "2y") -> dict[str, tuple[list[str], list[float]]]:
    """{symbol: (days, closes)}, oldest first, adjusted for splits but not for dividends."""
    out = {}
    for s, v in many(symbols, "1d", span).items():
        rows = {t.date().isoformat(): p for t, p in _series(v)}
        if rows:
            out[s] = (list(rows), list(rows.values()))
    return out


# ---------- daytime prices ----------

def symbols() -> list[str]:
    """Every ticker the site shows a price for, from the published site, or the watchlist if it can't be read."""
    try:
        with urllib.request.urlopen(f"{SITE_URL}/data/summary.json", timeout=30) as r:
            d = json.load(r)
        rows = [*d["benchmarks"], *d["stocks"], *(e for e in d.get("extra", []) if not e.get("ended"))]
        found = [x["ticker"] for x in rows]
    except (OSError, ValueError, KeyError) as e:
        print(f"  quotes: the site's list couldn't be read ({e}); using the watchlist", file=sys.stderr)
        with open(WATCHLIST, newline="") as fh:
            found = [*INDEX_FUNDS, *(row["ticker"] for row in csv.DictReader(fh))]
    return list(dict.fromkeys(found))


def is_open(at: datetime, now: datetime) -> bool:
    """Whether trading was still going on at the latest trade seen. The market shuts at 4pm, or at 1pm on a few days
    a year, which shows by there being no trades after it."""
    if at.time() >= clock(16):
        return False
    return not (clock(12, 59) <= at.time() <= clock(13, 5) and now - at > timedelta(minutes=30))


def snapshot(answers: dict[str, dict], now: datetime) -> dict:
    """What the site needs: {at, day, open, q: {ticker: [latest price, previous close]}}, for the latest market day."""
    last = {}
    for s, v in answers.items():
        rows, before = _series(v), v.get("previousClose") or v.get("chartPreviousClose")
        if rows and before:
            last[s] = (*rows[-1], before)
    if not last:
        return {"at": None, "day": None, "open": False, "q": {}}
    day = Counter(t.date() for t, *_ in last.values()).most_common(1)[0][0]
    last = {s: x for s, x in last.items() if x[0].date() == day}
    at = max(t for t, *_ in last.values())
    return {"at": at.isoformat(timespec="minutes"), "day": day.isoformat(), "open": is_open(at, now),
            "q": {s: [round(p, 4), round(before, 4)] for s, (_, p, before) in sorted(last.items())}}


def trouble(snap: dict, asked: int) -> str | None:
    """Why these prices shouldn't be shown, if they shouldn't."""
    if len(snap["q"]) < 0.8 * asked:
        return f"prices for only {len(snap['q'])} of {asked} stocks"
    move = median(abs(p / before - 1) for p, before in snap["q"].values())
    return f"the typical stock moved {move:.0%}" if move > 0.15 else None


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Write the latest prices for the site.")
    ap.add_argument("out", type=Path)
    ap.add_argument("--now", action="store_true", help="also outside market hours")
    a = ap.parse_args(argv)
    now = datetime.now(NY)
    if not a.now and not (now.weekday() < 5 and clock(9, 35) <= now.time() <= clock(18)):
        print("The market is shut; nothing to do.")
        return 0
    asked = symbols()
    snap = snapshot(many(asked, "5m", "1d"), now)
    why = trouble(snap, len(asked))
    if why:         # the pages keep the last prices, which say what time they are from
        print(f"{'::warning::' if os.environ.get('GITHUB_ACTIONS') else ''}Prices not updated: {why}")
        return 0
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(snap, separators=(",", ":")) + "\n")
    print(f"{len(snap['q'])} of {len(asked)} prices, {snap['at']}, market {'open' if snap['open'] else 'shut'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
