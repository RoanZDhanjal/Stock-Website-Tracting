from datetime import date

from pipeline import topfunds as tf


def test_week_of_is_monday():
    assert tf.week_of(date(2026, 12, 21)) == "2026-12-21"   # Monday
    assert tf.week_of(date(2026, 12, 25)) == "2026-12-21"   # Friday
    assert tf.week_of(date(2026, 12, 27)) == "2026-12-21"   # Sunday
    assert tf.week_of(date(2026, 12, 28)) == "2026-12-28"


def test_holding_growth_blends_and_caps():
    assert tf.holding_growth(0.10, 0.20) == 0.6 * 0.10 + 0.4 * 0.20
    assert tf.holding_growth(5.0, None) == 1.0          # capped at +100%
    assert tf.holding_growth(None, -3.0) == -0.5        # capped at -50%
    assert tf.holding_growth(None, None) is None
    assert tf.holding_growth(float("nan"), 0.1) == 0.1


def test_fund_projection_weights_only_covered_holdings():
    p = tf.fund_projection([
        {"weight": 0.3, "growth": 0.2},
        {"weight": 0.1, "growth": 0.6},
        {"weight": 0.2, "growth": None},
    ])
    assert abs(p["growth"] - (0.3 * 0.2 + 0.1 * 0.6) / 0.4) < 1e-12
    assert abs(p["coverage"] - 0.4) < 1e-12
    assert p["forecasts"] == 2
    assert tf.fund_projection([])["growth"] is None


def fund(t, g, **kw):
    return {"ticker": t, "name": kw.pop("name", t + " Fund"), "growth": g, "coverage": 0.5, "forecasts": 10,
            "assets": 5e9, "expense": 0.002, **kw}


def test_why_not_and_rank():
    funds = [
        fund("AAA", 0.10), fund("BBB", 0.30), fund("CCC", 0.20),
        fund("TINY", 0.90, assets=1e8),
        fund("PRICY", 0.90, expense=0.015),
        fund("LEV", 0.90, name="Ultra 3x Tech"),
        fund("THIN", 0.90, forecasts=2),
        fund("NONE", None),
    ]
    out = tf.rank(funds)
    assert [f["ticker"] for f in out[:3]] == ["BBB", "CCC", "AAA"]
    assert [f["rank"] for f in out[:3]] == [1, 2, 3]
    why = {f["ticker"]: f["excluded"] for f in out[3:]}
    assert all(f["rank"] is None for f in out[3:])
    assert why == {"LEV": "leveraged or inverse", "NONE": "no forecasts for its holdings",
                   "PRICY": "fees above 1% a year", "THIN": "too few forecasts for its holdings",
                   "TINY": "smaller than $1 billion"}


def week(wk, tickers, summary=None):
    return {"week": wk, "spy_at_rank": 600.0, "notes": {"summary": summary} if summary else None,
            "ranked": [{"ticker": t, "name": t, "growth": 0.1, "price_at_rank": 10.0, "rank": i + 1} for i, t in enumerate(tickers)]}


def test_merge_history_prefers_committed_and_skips_this_week():
    live = week("2027-01-04", ["OLD"])
    live["history"] = [{"week": "2026-12-28", "top": [{"ticker": "X"}]}, {"week": "2026-12-14", "top": [{"ticker": "TEST"}]}]
    committed = {"2027-01-04": week("2027-01-04", ["NEW"], "A take"), "2027-01-11": week("2027-01-11", ["NOW"])}
    h = tf.merge_history(committed, live, "2027-01-11")
    assert [x["week"] for x in h] == ["2027-01-04", "2026-12-28"]   # before the page started is dropped
    assert h[0]["top"][0]["ticker"] == "NEW" and h[0]["summary"] == "A take" and h[0]["spy"] == 600.0


def test_merge_history_carries_last_live_week_forward():
    h = tf.merge_history({}, week("2026-12-21", ["A", "B"]), "2026-12-28")
    assert h[0]["week"] == "2026-12-21" and [p["ticker"] for p in h[0]["top"]] == ["A", "B"]
    assert tf.merge_history({}, week("2026-12-28", ["A"]), "2026-12-28") == []
    assert tf.merge_history({}, week("2026-12-14", ["A"]), "2026-12-21") == []


def test_summarize_week_keeps_top_ten_ranked_only():
    doc = week("2026-12-14", [f"T{i}" for i in range(12)])
    doc["ranked"].append({"ticker": "X", "rank": None})
    assert len(tf.summarize_week(doc)["top"]) == 10


def test_quote_alternates_fix_korean_and_hong_kong_symbols():
    assert tf.quote_alternates("005930.KQ") == ["005930.KQ", "005930.KS"]
    assert tf.quote_alternates("005935") == ["005935.KS", "005935.KQ"]
    assert tf.quote_alternates("00939") == ["0939.HK"]
    assert tf.quote_alternates("NVDA") == ["NVDA"]
