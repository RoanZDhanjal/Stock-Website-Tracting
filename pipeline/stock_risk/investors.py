"""See what big investors are doing.

    python -m stock_risk.investors stock NVDA           # who owns it, are insiders buying or selling
    python -m stock_risk.investors fund berkshire       # a famous fund's latest 13F and what changed
    python -m stock_risk.investors popular              # stocks most owned across the famous funds
    python -m stock_risk.investors funds                # list the funds you can use

Data: Yahoo Finance (holders, insider trades) and SEC EDGAR 13F filings (free, public).
13F filings show US stock positions only, are filed up to 45 days after each quarter ends,
and don't show short positions - so they're a delayed snapshot, not live trades.

Educational tool, not financial advice.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime, timedelta

DISCLAIMER = ("Educational tool, not financial advice. Fund filings are 45+ days old when published, "
              "and copying them means buying after the professionals already have.")

# The SEC asks automated tools to identify themselves. Set SEC_USER_AGENT to
# "Your Name your@email.com" to follow their fair-access policy.
USER_AGENT = os.environ.get("SEC_USER_AGENT", "stock-analysis-script research@example.com")

FUNDS = {
    "berkshire":   (1067983, "Berkshire Hathaway", "Warren Buffett"),
    "pershing":    (1336528, "Pershing Square", "Bill Ackman"),
    "scion":       (1649339, "Scion Asset Management", "Michael Burry"),
    "bridgewater": (1350694, "Bridgewater Associates", "Ray Dalio's firm"),
    "duquesne":    (1536411, "Duquesne Family Office", "Stanley Druckenmiller"),
    "appaloosa":   (1656456, "Appaloosa", "David Tepper"),
    "ark":         (1697748, "ARK Invest", "Cathie Wood"),
    "renaissance": (1037389, "Renaissance Technologies", "quant fund"),
    "tiger":       (1167483, "Tiger Global", "Chase Coleman"),
    "baupost":     (1061768, "Baupost Group", "Seth Klarman"),
    "thirdpoint":  (1040273, "Third Point", "Dan Loeb"),
    "himalaya":    (1709323, "Himalaya Capital", "Li Lu"),
    "coatue":      (1135730, "Coatue Management", "Philippe Laffont"),
}


# ---------- SEC EDGAR ----------

def _get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "identity"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                time.sleep(0.12)            # SEC limit is 10 requests/second
                return resp.read()
        except Exception:
            if attempt == 2:
                raise
            time.sleep(1 + attempt)
    raise RuntimeError("unreachable")


@dataclass
class Holding:
    name: str
    cusip: str
    value: float        # US dollars
    shares: float
    share_class: str = ""


@dataclass
class Filing:
    period: str         # quarter end, e.g. 2026-09-30
    holdings: dict[str, Holding]    # by CUSIP

    @property
    def total(self) -> float:
        return sum(h.value for h in self.holdings.values())


def list_13f(cik: int) -> list[tuple[str, str]]:
    """Return [(accession_number, report_date)] for 13F-HR filings, newest first."""
    d = json.loads(_get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json"))
    r = d["filings"]["recent"]
    return [(a, rd) for f, a, rd in zip(r["form"], r["accessionNumber"], r["reportDate"]) if f == "13F-HR"]


def parse_info_table(xml_bytes: bytes) -> dict[str, Holding]:
    """Parse a 13F information table. Option positions (puts/calls) are skipped."""
    root = ET.fromstring(xml_bytes)
    out: dict[str, Holding] = {}
    for row in root.iter():
        if not row.tag.endswith("infoTable"):
            continue
        fields = {el.tag.split("}")[-1]: (el.text or "").strip() for el in row.iter()}
        if fields.get("putCall"):
            continue
        cusip = fields.get("cusip", "")
        value = float(fields.get("value") or 0)
        shares = float(fields.get("sshPrnamt") or 0)
        if cusip in out:
            out[cusip].value += value
            out[cusip].shares += shares
        else:
            out[cusip] = Holding(fields.get("nameOfIssuer", "?").title(), cusip, value, shares,
                                 fields.get("titleOfClass", "").upper())
    # Companies with several share classes (e.g. Alphabet A and C) get the class in their name.
    counts = Counter(h.name for h in out.values())
    for h in out.values():
        if counts[h.name] > 1 and h.share_class:
            h.name = f"{h.name} ({h.share_class})"
    return out


def load_filing(cik: int, accession: str, period: str) -> Filing:
    folder = f"https://www.sec.gov/Archives/edgar/data/{cik}/{accession.replace('-', '')}"
    items = json.loads(_get(f"{folder}/index.json"))["directory"]["item"]
    xmls = [i["name"] for i in items if i["name"].endswith(".xml") and i["name"] != "primary_doc.xml"]
    if not xmls:
        raise ValueError(f"no information table found in filing {accession}")
    holdings = parse_info_table(_get(f"{folder}/{xmls[0]}"))
    if period < "2023-01-01":                     # older filings reported value in $ thousands
        for h in holdings.values():
            h.value *= 1000
    return Filing(period, holdings)


@dataclass
class Change:
    name: str
    kind: str           # NEW / ADDED / TRIMMED / SOLD OUT
    shares_change: float
    pct_change: float   # vs previous shares (inf for NEW)
    value: float        # current value (previous value for SOLD OUT)


def compare(latest: Filing, previous: Filing, threshold: float = 0.10) -> list[Change]:
    """Positions opened, closed, or changed by at least `threshold` (10%) in share count."""
    changes = []
    for cusip, h in latest.holdings.items():
        old = previous.holdings.get(cusip)
        if old is None or old.shares == 0:
            changes.append(Change(h.name, "NEW", h.shares, float("inf"), h.value))
        else:
            pct = h.shares / old.shares - 1
            if abs(pct) >= threshold:
                changes.append(Change(h.name, "ADDED" if pct > 0 else "TRIMMED", h.shares - old.shares, pct, h.value))
    for cusip, old in previous.holdings.items():
        if cusip not in latest.holdings:
            changes.append(Change(old.name, "SOLD OUT", -old.shares, -1.0, old.value))
    order = {"NEW": 0, "ADDED": 1, "TRIMMED": 2, "SOLD OUT": 3}
    return sorted(changes, key=lambda c: (order[c.kind], -c.value))


def _money(v: float) -> str:
    for unit, div in (("T", 1e12), ("B", 1e9), ("M", 1e6), ("K", 1e3)):
        if abs(v) >= div:
            return f"${v / div:,.1f}{unit}"
    return f"${v:,.0f}"


def _stale(period: str) -> bool:
    return datetime.strptime(period, "%Y-%m-%d").date() < date.today() - timedelta(days=200)


def show_fund(key: str, top: int = 15) -> None:
    cik, name, who = FUNDS[key]
    filings = list_13f(cik)
    if not filings:
        raise ValueError("no 13F filings found")
    latest = load_filing(cik, *filings[0])
    print(f"\n{name} ({who}) - holdings as of {latest.period}: {len(latest.holdings)} stocks, {_money(latest.total)}")
    if _stale(latest.period):
        print("  ! This is their most recent 13F and it's old - the fund may have stopped filing.")
    print(f"\n  Top {top} positions:")
    for h in sorted(latest.holdings.values(), key=lambda h: -h.value)[:top]:
        print(f"    {h.name[:34]:<34} {_money(h.value):>10}  {h.value / latest.total:6.1%} of portfolio")

    if len(filings) > 1:
        prev = load_filing(cik, *filings[1])
        changes = compare(latest, prev)
        print(f"\n  Changes since {prev.period} (new, sold out, or share count moved 10%+):")
        if not changes:
            print("    none")
        for c in changes[:25]:
            pct = "" if c.kind in ("NEW", "SOLD OUT") else f"{c.pct_change:+.0%} shares"
            print(f"    {c.kind:<9} {c.name[:34]:<34} {pct:>12}  {_money(c.value):>10}")
        if len(changes) > 25:
            print(f"    ... and {len(changes) - 25} more")


def show_popular(top: int = 20) -> None:
    """Which stocks appear in the most famous funds' latest filings (skipping stale filers)."""
    count: Counter[str] = Counter()
    owners: dict[str, list[str]] = {}
    used = []
    for key, (cik, name, _who) in FUNDS.items():
        try:
            filings = list_13f(cik)
            if not filings or _stale(filings[0][1]):
                continue
            f = load_filing(cik, *filings[0])
        except Exception as e:
            print(f"  ({name}: skipped - {e})", file=sys.stderr)
            continue
        used.append(name)
        # only count meaningful positions: at least 1% of that fund's portfolio
        # group share classes (Alphabet A + C) into one company per fund
        by_company: Counter[str] = Counter()
        for h in f.holdings.values():
            by_company[h.name.split(" (")[0]] += h.value
        for company, value in by_company.items():
            if value / f.total >= 0.01:
                count[company] += 1
                owners.setdefault(company, []).append(key)
    print(f"\nMost widely held stocks across {len(used)} famous funds (positions >= 1% of the fund):")
    for company, n in count.most_common(top):
        if n < 2:
            break
        print(f"  {company[:34]:<34} {n:>2} funds   {', '.join(owners[company])}")


# ---------- Yahoo Finance: per-stock view ----------

def show_stock(ticker: str) -> None:
    import yfinance as yf

    t = yf.Ticker(ticker)
    print(f"\n{ticker.upper()}")
    try:
        mh = t.major_holders
        vals = dict(zip(mh.index, mh.iloc[:, 0])) if mh is not None else {}
        if vals:
            print(f"  Owned by institutions: {vals.get('institutionsPercentHeld', 0):.0%}  "
                  f"({int(vals.get('institutionsCount', 0)):,} firms)   "
                  f"Owned by insiders: {vals.get('insidersPercentHeld', 0):.1%}")
    except Exception:
        pass

    ih = t.institutional_holders
    if ih is not None and not ih.empty:
        print(f"\n  Biggest institutional holders (reported {ih['Date Reported'].max():%Y-%m-%d}):")
        for _, row in ih.head(10).iterrows():
            chg = row.get("pctChange")
            chg_s = f"{chg:+.1%} last qtr" if chg == chg else ""
            print(f"    {row['Holder'][:36]:<36} {row['pctHeld']:6.2%}  {_money(row['Value']):>10}  {chg_s}")
        adders = (ih["pctChange"] > 0.01).sum()
        cutters = (ih["pctChange"] < -0.01).sum()
        print(f"    Top holders: {adders} added >1%, {cutters} cut >1% last quarter")

    tx = t.insider_transactions
    if tx is not None and not tx.empty:
        tx = tx.copy()
        tx["Start Date"] = tx["Start Date"].astype("datetime64[ns]")
        recent = tx[tx["Start Date"] >= datetime.now() - timedelta(days=183)]
        text = recent["Text"].fillna("").str.lower()
        buys = recent[text.str.startswith("purchase")]
        sells = recent[text.str.startswith("sale")]
        print(f"\n  Insider trades, last 6 months (open-market only):")
        print(f"    Bought: {len(buys):>3} trades  {_money(buys['Value'].sum()):>10}")
        print(f"    Sold:   {len(sells):>3} trades  {_money(sells['Value'].sum()):>10}")
        if len(buys) and buys["Value"].sum() > 1e6:
            print("    -> Insiders spending their own money is one of the more meaningful signals.")
        elif len(sells) and not len(buys):
            print("    -> Only selling. Common for execs paid in stock, so on its own it's a weak signal.")
        for _, row in buys.head(5).iterrows():
            print(f"      BUY  {row['Start Date']:%Y-%m-%d}  {str(row['Insider'])[:24]:<24} {str(row['Position'])[:20]:<20} {_money(row['Value'])}")

    # Which famous funds hold it? Match by issuer name from their latest 13F (cheap enough).
    try:
        info_name = (t.info or {}).get("longName", "") or ""
    except Exception:
        info_name = ""
    if info_name:
        def first_word(n: str) -> str:
            words = [w for w in n.lower().replace(",", " ").replace("-", " ").replace(".", " ").split() if w != "the"]
            return words[0] if words else ""
        key_word = first_word(info_name)
        holders = []
        for key, (cik, name, who) in FUNDS.items():
            try:
                filings = list_13f(cik)
                if not filings or _stale(filings[0][1]):
                    continue
                f = load_filing(cik, *filings[0])
            except Exception:
                continue
            for h in f.holdings.values():
                if first_word(h.name) == key_word:
                    holders.append((name, who, h.value, h.value / f.total))
                    break
        print(f"\n  Famous funds holding it (latest 13F):")
        if not holders:
            print("    none of the tracked funds")
        for name, who, val, pct in sorted(holders, key=lambda x: -x[3]):
            print(f"    {name:<26} {who:<22} {_money(val):>10}  {pct:6.1%} of their portfolio")


# ---------- CLI ----------

def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Follow what big investors are doing. " + DISCLAIMER)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("stock", help="who owns a stock and whether insiders are buying")
    s.add_argument("tickers", nargs="+")
    f = sub.add_parser("fund", help="a famous fund's latest holdings and changes")
    f.add_argument("names", nargs="+", choices=sorted(FUNDS), metavar="FUND")
    f.add_argument("--top", type=int, default=15)
    sub.add_parser("popular", help="stocks held by the most famous funds")
    sub.add_parser("funds", help="list available funds")
    args = ap.parse_args(argv)

    if args.cmd == "funds":
        for key, (_cik, name, who) in FUNDS.items():
            print(f"  {key:<12} {name:<26} {who}")
    elif args.cmd == "fund":
        for n in args.names:
            show_fund(n, args.top)
    elif args.cmd == "popular":
        show_popular()
    elif args.cmd == "stock":
        for t in args.tickers:
            show_stock(t)
    print(f"\n{DISCLAIMER}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
