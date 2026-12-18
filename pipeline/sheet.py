"""Read the research list from the "StockScope - Growth Stocks" Google Sheet.

The sheet named in data/watchlist_sheet.json must be shared as "Anyone with the link can view".
Each daily build downloads it as CSV; if that fails (network, sharing changed, columns renamed),
the build falls back to the copy in data/watchlist.csv so the site still updates.

    python -m pipeline.sheet          # check the sheet and show what the build would use
    python -m pipeline.sheet --save   # also refresh the backup copy in data/watchlist.csv
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "data" / "watchlist_sheet.json"
BACKUP = ROOT / "data" / "watchlist.csv"

COLUMNS = ["category", "company", "ticker", "size", "sector", "driver", "projected_growth", "metric",
           "forecast_period", "thesis", "main_risk", "source", "source_date"]

# Header text in the sheet (lower case, punctuation removed) -> column name used by the pipeline.
HEADERS = {
    "category": ["category", "group", "theme"],
    "company": ["company", "company name", "name"],
    "ticker": ["ticker", "symbol", "ticker symbol"],
    "size": ["approx size", "size", "market cap", "company size"],
    "sector": ["sector", "industry"],
    "driver": ["main growth driver", "growth driver", "driver"],
    "projected_growth": ["projected growth", "projected growth %", "growth", "growth %", "projected growth pct"],
    "metric": ["metric"],
    "forecast_period": ["forecast period", "period"],
    "thesis": ["forecast detail why it s on the list", "forecast detail", "why it s on the list", "thesis", "notes"],
    "main_risk": ["main risk", "risk", "risks"],
    "source": ["source", "sources"],
    "source_date": ["source date", "date"],
}
TICKER_RE = re.compile(r"^[A-Z0-9][A-Z0-9.\-]{0,9}$")


def _norm(h: str) -> str:
    return " ".join(re.sub(r"[^a-z0-9%]+", " ", (h or "").lower()).replace("%", " % ").split())


def load_config(path: Path = CONFIG) -> dict | None:
    if not path.exists():
        return None
    cfg = json.loads(path.read_text())
    return cfg if cfg.get("id") else None


def csv_urls(cfg: dict) -> list[str]:
    """Download links for one tab, most exact first."""
    base = f"https://docs.google.com/spreadsheets/d/{cfg['id']}"
    urls = []
    if cfg.get("gid") is not None:
        urls.append(f"{base}/export?format=csv&gid={cfg['gid']}")
    if cfg.get("tab"):
        urls.append(f"{base}/gviz/tq?tqx=out:csv&sheet={urllib.parse.quote(cfg['tab'])}")
    return urls


def fetch_text(url: str, timeout: float = 30) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "StockScope-build"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        body = r.read().decode("utf-8-sig")
    if body.lstrip().lower().startswith(("<!doctype", "<html")):
        # A private sheet answers with a Google sign-in page instead of CSV.
        raise ValueError("got a web page instead of CSV: is the sheet shared as 'Anyone with the link'?")
    return body


def parse_growth(v: str) -> str:
    """'107', '107%', ' 60.6 ' -> '107' / '60.6'; anything else -> ''."""
    s = (v or "").strip().replace(",", "").rstrip("%").strip()
    try:
        x = float(s)
    except ValueError:
        return ""
    return f"{x:g}"


def parse_rows(text: str) -> tuple[list[dict], list[str]]:
    """Sheet CSV -> rows with the pipeline's column names, plus warnings. Raises if unusable."""
    table = [r for r in csv.reader(io.StringIO(text)) if any(c.strip() for c in r)]
    if not table:
        raise ValueError("the sheet is empty")
    header = [_norm(h) for h in table[0]]
    lookup = {syn: col for col, syns in HEADERS.items() for syn in syns}
    where: dict[str, int] = {}
    for i, h in enumerate(header):
        col = lookup.get(h) or lookup.get(h.replace(" %", "").strip())
        if col and col not in where:
            where[col] = i
    if "ticker" not in where:
        raise ValueError(f"no Ticker column in the header row: {table[0]}")

    rows, warnings, seen = [], [], set()
    for n, raw in enumerate(table[1:], start=2):
        get = lambda c: raw[where[c]].strip() if c in where and where[c] < len(raw) else ""  # noqa: E731
        t = get("ticker").upper()
        if not t:
            continue
        if not TICKER_RE.match(t):
            warnings.append(f"row {n}: skipped '{get('ticker')}' (not a ticker symbol)")
            continue
        if t in seen:
            warnings.append(f"row {n}: skipped duplicate {t}")
            continue
        seen.add(t)
        r = {c: get(c) for c in COLUMNS}
        r["ticker"] = t
        r["company"] = r["company"] or t
        r["category"] = r["category"] or "Other"
        r["projected_growth"] = parse_growth(r["projected_growth"])
        rows.append(r)
    if not rows:
        raise ValueError("no rows with a ticker")
    return rows, warnings


def fetch_rows(cfg: dict) -> tuple[list[dict], list[str]]:
    errors = []
    for url in csv_urls(cfg):
        try:
            return parse_rows(fetch_text(url))
        except Exception as e:  # try the next link, then let the caller fall back
            errors.append(f"{url.split('?')[0].rsplit('/', 1)[-1]}: {e}")
    raise RuntimeError("; ".join(errors) or "no sheet link configured")


def write_csv(rows: list[dict], path: Path = BACKUP) -> None:
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--save", action="store_true", help=f"write the sheet to {BACKUP.relative_to(ROOT)}")
    args = ap.parse_args(argv)
    cfg = load_config()
    if not cfg:
        print(f"No sheet configured in {CONFIG.relative_to(ROOT)}.")
        return 1
    rows, warnings = fetch_rows(cfg)
    for w in warnings:
        print("  warning:", w)
    print(f"{len(rows)} companies in '{cfg.get('tab', 'sheet')}'.")
    if args.save:
        write_csv(rows)
        print(f"Saved to {BACKUP.relative_to(ROOT)}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
