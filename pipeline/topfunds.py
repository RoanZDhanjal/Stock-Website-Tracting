"""Top 10 funds of the week.

Once a week (on the first build of each week) every fund in data/fund_universe.csv is ranked by the
*projected growth of what it owns*: for each of the fund's top holdings, Yahoo Finance's analyst consensus
for next fiscal year's revenue growth and earnings growth (each capped to -50%..+100% so one tiny company
with a wild forecast can't dominate), blended 60/40, then averaged by holding weight. Funds that are
small (< $1B), expensive (> 1% a year), leveraged or inverse, or whose top holdings carry too few
forecasts are listed but not ranked.

The ranking is frozen for the week. A file committed in data/fund_weeks/<monday>.json wins (that is
where the weekly write-up lands, with a short take on each fund); otherwise the copy already on the live
site is reused if it is for this week; otherwise it is computed fresh. Prices, returns and risk are
refreshed on every build, and earlier weeks are kept with how their picks have done since.

The list is ETFs only: Yahoo's price history for mutual funds misses their year-end payouts, which would make
their returns (and how a pick has done since) look far worse than they were.
"""
from __future__ import annotations

import csv
import json
import math
import sys
import urllib.request
from datetime import date, timedelta
from pathlib import Path

from .stock_risk import data as yfdata

ROOT = Path(__file__).resolve().parent.parent
UNIVERSE = ROOT / "data" / "fund_universe.csv"
WEEKS = ROOT / "data" / "fund_weeks"
CAP = (-0.5, 1.0)
MIN_ASSETS, MAX_FEE, MIN_COVER, MIN_FORECASTS = 1e9, 0.01, 0.20, 3
KEEP_WEEKS = 26
FIRST_WEEK = "2026-12-21"   # the page started this week; anything earlier was a test ranking


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


def ok(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def week_of(d: date) -> str:
    """The Monday of the week a date falls in (weeks run Monday to Sunday)."""
    return (d - timedelta(days=d.weekday())).isoformat()


def holding_growth(rev, eps):
    """Blend next year's revenue and earnings growth forecasts, each capped. None if neither is known."""
    r = clamp(rev, *CAP) if ok(rev) else None
    e = clamp(eps, *CAP) if ok(eps) else None
    if r is not None and e is not None:
        return 0.6 * r + 0.4 * e
    return r if r is not None else e


def fund_projection(holdings: list[dict]) -> dict:
    """Weight-averaged projected growth over the holdings that have a forecast."""
    covered = [h for h in holdings if ok(h.get("growth")) and ok(h.get("weight")) and h["weight"] > 0]
    w = sum(h["weight"] for h in covered)
    if w <= 0:
        return {"growth": None, "coverage": 0.0, "forecasts": 0}
    return {"growth": sum(h["weight"] * h["growth"] for h in covered) / w, "coverage": w, "forecasts": len(covered)}


def why_not(f: dict) -> str | None:
    """Why a fund is listed but not ranked (None if it can be ranked)."""
    name = (f.get("name") or "").lower()
    if any(k in name for k in ("2x", "3x", "ultra", "inverse", "short ", "bear", "leveraged")):
        return "leveraged or inverse"
    if not ok(f.get("growth")):
        return "no forecasts for its holdings"
    if f.get("forecasts", 0) < MIN_FORECASTS or f.get("coverage", 0) < MIN_COVER:
        return "too few forecasts for its holdings"
    if ok(f.get("assets")) and f["assets"] < MIN_ASSETS:
        return "smaller than $1 billion"
    if ok(f.get("expense")) and f["expense"] > MAX_FEE:
        return "fees above 1% a year"
    return None


def rank(funds: list[dict]) -> list[dict]:
    """Rankable funds first by projected growth (rank 1..n), then the rest with the reason they weren't ranked."""
    for f in funds:
        f["excluded"] = why_not(f)
    good = sorted([f for f in funds if not f["excluded"]], key=lambda f: -f["growth"])
    for i, f in enumerate(good, 1):
        f["rank"] = i
    rest = sorted([f for f in funds if f["excluded"]], key=lambda f: f["ticker"])
    for f in rest:
        f["rank"] = None
    return good + rest


def merge_history(committed: dict[str, dict], live: dict | None, this_week: str) -> list[dict]:
    """Earlier weeks, newest first: committed files win over the copy carried forward from the live site."""
    by_week: dict[str, dict] = {}
    for h in (live or {}).get("history", []) or []:
        if h.get("week") and FIRST_WEEK <= h["week"] < this_week:
            by_week[h["week"]] = h
    if live and live.get("week") and FIRST_WEEK <= live["week"] < this_week and live.get("ranked"):
        by_week[live["week"]] = summarize_week(live)
    for wk, doc in committed.items():
        if wk < this_week:
            by_week[wk] = summarize_week(doc)
    return [by_week[k] for k in sorted(by_week, reverse=True)][:KEEP_WEEKS]


def summarize_week(doc: dict) -> dict:
    top = [f for f in doc.get("ranked", []) if f.get("rank")][:10]
    return {"week": doc["week"], "summary": (doc.get("notes") or {}).get("summary"), "spy": doc.get("spy_at_rank"),
            "top": [{"ticker": f["ticker"], "name": f.get("name"), "growth": f.get("growth"), "price": f.get("price_at_rank")} for f in top]}


# ---------------------------------------------------------------- network
def load_universe() -> list[dict]:
    with open(UNIVERSE, newline="") as fh:
        return [{"ticker": r["ticker"].strip().upper(), "theme": r["theme"].strip()} for r in csv.DictReader(fh) if r.get("ticker")]


def load_committed() -> dict[str, dict]:
    out = {}
    for p in sorted(WEEKS.glob("*.json")):
        try:
            doc = json.loads(p.read_text())
            out[doc["week"]] = doc
        except Exception as e:   # a broken file shouldn't stop the site
            print(f"  fund week {p.name}: unreadable ({e})", file=sys.stderr)
    return out


def fetch_live(url: str) -> dict | None:
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "StockScope build"}), timeout=20) as r:
            return json.loads(r.read().decode())
    except Exception as e:
        print(f"  live top-funds copy not available ({e})", file=sys.stderr)
        return None


def fetch_fund(t: str) -> dict:
    import yfinance as yf
    tk = yf.Ticker(t)
    info = tk.info or {}
    fd = tk.funds_data
    th = fd.top_holdings
    ov = fd.fund_overview or {}
    hold = [{"ticker": str(sym).upper(), "name": str(row.iloc[0]), "weight": float(row.iloc[-1])} for sym, row in th.iterrows()] if th is not None else []
    fee = info.get("netExpenseRatio")
    fee = fee / 100 if ok(fee) else info.get("annualReportExpenseRatio")
    return {
        "ticker": t, "name": info.get("longName") or info.get("shortName") or t,
        "type": "Mutual fund" if info.get("quoteType") == "MUTUALFUND" else "ETF",
        "category": ov.get("categoryName") or info.get("category"), "family": ov.get("family") or info.get("fundFamily"),
        "assets": info.get("totalAssets") if ok(info.get("totalAssets")) else None,
        "expense": fee if ok(fee) else None,
        "holdings": hold, "top10_weight": sum(h["weight"] for h in hold),
    }


def fetch_estimates(t: str) -> dict:
    import yfinance as yf
    tk = yf.Ticker(t)
    out = {"rev": None, "eps": None, "analysts": None}
    try:
        ee = tk.earnings_estimate
        if ee is not None and "+1y" in ee.index:
            out["eps"] = float(ee.loc["+1y", "growth"]) if ok(float(ee.loc["+1y", "growth"])) else None
            out["analysts"] = int(ee.loc["+1y", "numberOfAnalysts"]) if ok(float(ee.loc["+1y", "numberOfAnalysts"])) else None
    except Exception:
        pass
    try:
        re_ = tk.revenue_estimate
        if re_ is not None and "+1y" in re_.index and ok(float(re_.loc["+1y", "growth"])):
            out["rev"] = float(re_.loc["+1y", "growth"])
    except Exception:
        pass
    return out


def quote_alternates(t: str) -> list[str]:
    """Yahoo's fund holdings sometimes give Korean and Hong Kong stocks in a form its own quotes don't use:
    Samsung as 005930.KQ (it trades as .KS), Samsung's preferred shares as a bare 005935, banks as 00939."""
    import re
    if re.fullmatch(r"\d{6}\.KQ", t):
        return [t, t[:-3] + ".KS"]
    if re.fullmatch(r"\d{6}", t):
        return [t + ".KS", t + ".KQ"]
    if re.fullmatch(r"\d{5}", t):
        return [f"{int(t):04d}.HK"]
    return [t]


def estimates_for(t: str) -> dict:
    """Forecasts for a holding, trying the other spellings of its symbol when the first has none."""
    out = {}
    for sym in quote_alternates(t):
        out = _safe(fetch_estimates, sym) or {}
        if ok(out.get("rev")) or ok(out.get("eps")):
            return out
    return out


def compute_week(universe: list[dict], prices: dict, workers: int = 4) -> list[dict]:
    from concurrent.futures import ThreadPoolExecutor
    theme = {u["ticker"]: u["theme"] for u in universe}
    funds = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for t, f in zip([u["ticker"] for u in universe], pool.map(lambda t: _safe(fetch_fund, t), [u["ticker"] for u in universe])):
            if f:
                f["theme"] = theme[t]
                funds.append(f)
    tickers = sorted({h["ticker"] for f in funds for h in f["holdings"] if h["ticker"] and " " not in h["ticker"]})
    print(f"  forecasts for {len(tickers)} holdings...")
    est = dict(zip(tickers, ThreadPoolExecutor(max_workers=workers).map(estimates_for, tickers)))
    for f in funds:
        for h in f["holdings"]:
            e = est.get(h["ticker"], {})
            h.update({"rev": e.get("rev"), "eps": e.get("eps"), "analysts": e.get("analysts"), "growth": holding_growth(e.get("rev"), e.get("eps"))})
        f.update(fund_projection(f["holdings"]))
        f["price_at_rank"] = (prices.get(f["ticker"]) or {}).get("price")
    return rank(funds)


def _safe(fn, t):
    try:
        return fn(t)
    except Exception as e:
        print(f"  {t}: skipped ({e})", file=sys.stderr)
        return None


def price_stats(tickers: list[str]) -> dict:
    """Latest closing price, 1-day / YTD / 1-year return, yearly volatility and worst drop over the past year."""
    import yfinance as yf
    if not tickers:
        return {}
    df = yf.download(sorted(set(tickers)), period="13mo", interval="1d", auto_adjust=True, progress=False, threads=True)["Close"]
    if not hasattr(df, "columns"):
        df = df.to_frame(sorted(set(tickers))[0])
    out = {}
    for t in df.columns:
        s = yfdata.finished(df[t].dropna())
        if len(s) < 30:
            continue
        last = float(s.iloc[-1])
        year = s[s.index >= s.index[-1] - timedelta(days=365)]
        ytd = s[s.index.year == s.index[-1].year]
        rets = year.pct_change().dropna()
        out[str(t)] = {
            "price": round(last, 2), "date": str(s.index[-1].date()),
            "change_1d": round(last / float(s.iloc[-2]) - 1, 4),
            "change_ytd": round(last / float(ytd.iloc[0]) - 1, 4) if len(ytd) > 1 else None,
            "change_1y": round(last / float(year.iloc[0]) - 1, 4),
            "volatility": round(float(rets.std() * math.sqrt(252)), 4),
            "max_drop": round(float((year / year.cummax() - 1).min()), 4),
        }
    return out


def build(out_dir: Path, as_of: date, on_list: dict[str, str], live_url: str, force: bool = False) -> dict:
    universe = load_universe()
    this_week = week_of(as_of)
    committed = load_committed()
    live = fetch_live(live_url)
    history_tickers = set()
    for h in merge_history(committed, live, this_week):
        history_tickers |= {p["ticker"] for p in h["top"]}
    prices = price_stats([u["ticker"] for u in universe] + sorted(history_tickers) + ["SPY"])

    if not force and this_week in committed:
        doc, source = committed[this_week], "committed"
    elif not force and live and live.get("week") == this_week and live.get("ranked"):
        doc, source = {k: live.get(k) for k in ("week", "ranked_on", "ranked", "notes", "spy_at_rank")}, "live"
    else:
        print("Ranking funds for the week...")
        doc, source = {"week": this_week, "ranked_on": as_of.isoformat(), "ranked": compute_week(universe, prices), "notes": None,
                       "spy_at_rank": (prices.get("SPY") or {}).get("price")}, "fresh"

    for f in doc["ranked"]:
        f["stats"] = prices.get(f["ticker"])
        for h in f.get("holdings", []):
            h["on_list"] = h["ticker"] in on_list
    history = merge_history(committed, live, this_week)
    spy_now = (prices.get("SPY") or {}).get("price")
    for h in history:
        for p in h["top"]:
            now = (prices.get(p["ticker"]) or {}).get("price")
            p["since"] = round(now / p["price"] - 1, 4) if ok(now) and ok(p.get("price")) and p["price"] else None
        spy_then = h.get("spy")
        h["spy_since"] = round(spy_now / spy_then - 1, 4) if ok(spy_now) and ok(spy_then) else None
        got = [p["since"] for p in h["top"] if ok(p["since"])]
        h["avg_since"] = round(sum(got) / len(got), 4) if got else None

    out = {
        "week": doc["week"], "ranked_on": doc.get("ranked_on"), "source": source,
        "spy_at_rank": doc.get("spy_at_rank"),
        "ranked": doc["ranked"], "notes": doc.get("notes"), "history": history,
        "rules": {"cap": CAP, "min_assets": MIN_ASSETS, "max_fee": MAX_FEE, "min_cover": MIN_COVER, "min_forecasts": MIN_FORECASTS},
        "universe_size": len(universe),
    }
    with open(out_dir / "topfunds.json", "w") as fh:
        json.dump(out, fh, separators=(",", ":"), default=lambda o: None)
    ranked = [f for f in doc["ranked"] if f.get("rank")]
    print(f"Top funds: week of {doc['week']} ({source}), {len(ranked)} ranked, top 3: {', '.join(f['ticker'] for f in ranked[:3])}")
    return out


def main(argv=None) -> int:
    """Rank this week's funds now and print the top 10 (for checking, or for the weekly write-up)."""
    import argparse
    ap = argparse.ArgumentParser(description=main.__doc__)
    ap.add_argument("--save", action="store_true", help="also write data/fund_weeks/<monday>.json (without notes)")
    args = ap.parse_args(argv)
    universe = load_universe()
    prices = price_stats([u["ticker"] for u in universe] + ["SPY"])
    today = date.today()
    ranked = compute_week(universe, prices)
    doc = {"week": week_of(today), "ranked_on": today.isoformat(), "spy_at_rank": (prices.get("SPY") or {}).get("price"), "ranked": ranked, "notes": None}
    for f in [f for f in ranked if f.get("rank")][:10]:
        print(f"{f['rank']:>2}. {f['ticker']:<6} {f['growth']*100:6.1f}%  cover {f['coverage']*100:4.0f}%  {f['name']}")
    if args.save:
        WEEKS.mkdir(parents=True, exist_ok=True)
        (WEEKS / f"{doc['week']}.json").write_text(json.dumps(doc, indent=1, default=lambda o: None))
        print(f"saved data/fund_weeks/{doc['week']}.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
