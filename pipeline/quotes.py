"""Prices for many stocks at once, from the small endpoint behind Yahoo's own list pages.

One request covers 20 stocks, so 1,500 take about 75 requests, where asking stock by stock gets
refused for asking too often."""

import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from zoneinfo import ZoneInfo

HOSTS = ("https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com")
BATCH = 20                      # it refuses more
NY = ZoneInfo("America/New_York")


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
