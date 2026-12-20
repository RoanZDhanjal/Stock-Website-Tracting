import math

import numpy as np
import pandas as pd

from pipeline import build


def test_num_handles_missing():
    assert build.num(None) is None and build.num(float("nan")) is None and build.num("x") is None
    assert build.num(1.23456, 2) == 1.23


def test_name_matching_13f_issuers():
    assert build.names_match(build.name_key("NVIDIA CORP"), build.name_key("NVIDIA Corporation"))
    assert build.names_match(build.name_key("DISNEY WALT CO"), build.name_key("The Walt Disney Company"))
    assert build.names_match(build.name_key("TAIWAN SEMICONDUCTOR MFG LTD"),
                             build.name_key("Taiwan Semiconductor Manufacturing Company Limited"))
    assert build.names_match(build.name_key("ALPHABET INC"), build.name_key("Alphabet Inc."))
    assert not build.names_match(build.name_key("ADVANCED DRAINAGE SYS INC"),
                                 build.name_key("Advanced Micro Devices, Inc."))
    assert not build.names_match(build.name_key("GE HEALTHCARE"), build.name_key("GE Aerospace"))


def test_changes_and_ytd():
    idx = pd.bdate_range("2025-12-01", "2026-03-31")
    p = pd.Series(np.linspace(100, 200, len(idx)), index=idx)
    assert build.pct_change(p, 1) > 0
    assert build.pct_change(p, 10_000) is None
    last_2025 = p[p.index.year == 2025].iloc[-1]
    assert math.isclose(build.ytd_change(p), 200 / last_2025 - 1, rel_tol=1e-3)


def test_watchlist_loads():
    rows = build.load_watchlist()
    assert len(rows) >= 80
    tickers = [r["ticker"] for r in rows]
    assert len(tickers) == len(set(tickers))
    nvda = next(r for r in rows if r["ticker"] == "NVDA")
    assert nvda["projected_growth"] == 0.75


def test_load_extra_dedupes_and_skips_covered(tmp_path):
    f = tmp_path / "extra.csv"
    f.write_text("ticker,name,kind\nvoo,Vanguard S&P 500 ETF,fund\nAAPL,Apple,stock\nAAPL,Apple again,stock\nNVDA,Nvidia,stock\n")
    rows = build.load_extra(f, skip={"NVDA"})
    assert [r["ticker"] for r in rows] == ["VOO", "AAPL"]
    assert rows[0] == {"ticker": "VOO", "name": "Vanguard S&P 500 ETF", "kind": "fund"}
    assert build.load_extra(tmp_path / "missing.csv") == []


def test_revisions_from_yahoo_tables():
    trend = pd.DataFrame({"current": [9.6, 16.0], "7daysAgo": [9.6, 16.0], "30daysAgo": [9.3, 15.0],
                          "90daysAgo": [9.3, 20.0]}, index=["0y", "+1y"])
    revs = pd.DataFrame({"upLast7days": [1, 1], "upLast30days": [40, 30], "downLast30days": [2, 10],
                         "downLast7Days": [0, 0]}, index=["0y", "+1y"])
    r = build.revisions_from_tables(trend, revs)
    assert r["eps_period"] == "next fiscal year" and r["eps_estimate"] == 16.0
    assert r["eps_rev_30d"] == round(1 / 15, 4) and r["eps_rev_90d"] == -0.2
    assert (r["eps_up_30d"], r["eps_down_30d"], r["eps_rev_breadth"]) == (30, 10, 0.5)
    assert r["eps_rev_7d"] == 0.0 and r["eps_estimate_7d"] == 16.0 and (r["eps_up_7d"], r["eps_down_7d"]) == (1, 0)


def test_revisions_handle_losses_missing_rows_and_no_data():
    trend = pd.DataFrame({"current": [-1.2, float("nan")], "30daysAgo": [-1.0, 1.0], "90daysAgo": [0.01, 1.0]},
                         index=["0y", "+1y"])
    r = build.revisions_from_tables(trend, None)
    assert r["eps_period"] == "this fiscal year"
    assert r["eps_rev_30d"] == -0.2          # a bigger loss is a cut, even though the number got "smaller"
    assert r["eps_rev_90d"] is None          # base too close to zero to give a meaningful percent
    assert r["eps_up_30d"] is None
    assert build.revisions_from_tables(None, None) == dict.fromkeys(build.REVISION_KEYS)
    assert build.revisions_from_tables(pd.DataFrame(), pd.DataFrame())["eps_estimate"] is None


def test_short_interest_from_info():
    s = build.short_interest_from_info({"shortPercentOfFloat": 0.2079, "shortRatio": 3.34, "sharesShort": 120,
                                        "sharesShortPriorMonth": 100, "dateShortInterest": 1795996800})
    assert s == {"short_pct_float": 0.2079, "short_ratio": 3.34, "short_change": 0.2, "short_date": "2026-11-30"}
    assert build.short_interest_from_info({})["short_pct_float"] is None


def test_chart_history_keeps_daily_candles_and_volume():
    import pandas as pd
    from pipeline.build import chart_history

    idx = pd.to_datetime(["2026-12-17", "2026-12-18"])
    df = pd.DataFrame({"Open": [1.234, 2.0], "High": [1.5, 2.5], "Low": [1.0, 1.9], "Close": [1.4, 2.4],
                       "Volume": [1000.0, float("nan")]}, index=idx)
    h = chart_history(df)
    assert h["dates"] == ["2026-12-17", "2026-12-18"]
    assert h["open"] == [1.23, 2.0] and h["high"] == [1.5, 2.5] and h["low"] == [1.0, 1.9] and h["close"] == [1.4, 2.4]
    assert h["volume"] == [1000, 0]          # whole shares; a missing volume becomes 0
