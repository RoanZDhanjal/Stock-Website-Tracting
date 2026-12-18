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
