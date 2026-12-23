import math

from pipeline import ratings


def test_percentile_ranks_direction_and_ties():
    r = ratings.percentile_ranks({"a": 1, "b": 2, "c": 3}, higher_is_better=True)
    assert r == {"a": 0, "b": 50, "c": 100}
    r = ratings.percentile_ranks({"a": 1, "b": 2, "c": 3}, higher_is_better=False)
    assert r["a"] == 100 and r["c"] == 0
    r = ratings.percentile_ranks({"a": 1, "b": 1, "c": 3}, higher_is_better=True)
    assert r["a"] == r["b"] == 25


def test_letter_and_label_bounds():
    assert ratings.letter(100) == "A+" and ratings.letter(0) == "F" and ratings.letter(None) is None
    assert ratings.label(5) == "Top rated" and ratings.label(1) == "Bottom"


def _metrics(v):
    keys = [k for f in ratings.FACTORS.values() for k, _ in f]
    return {k: v for k in keys}


def test_better_stock_scores_higher_and_negative_valuations_ignored():
    good = _metrics(1.0) | {"forward_pe": 10, "price_to_sales": 2, "peg": 1, "risk_score": 2, "debt_to_equity": 0.1, "short_pct_float": 0.01}
    bad = _metrics(-0.5) | {"forward_pe": 80, "price_to_sales": 30, "peg": 4, "risk_score": 9, "debt_to_equity": 3, "short_pct_float": 0.3}
    loss = _metrics(0.2) | {"forward_pe": -5, "peg": None, "price_to_sales": float("nan")}
    out = ratings.grade_universe({"GOOD": good, "BAD": bad, "LOSS": loss})
    assert out["GOOD"]["quant"] > out["BAD"]["quant"]
    assert out["GOOD"]["factors"]["value"]["grade"] == "A+"
    # negative P/E and NaN P/S don't count, and analysts' price targets alone don't make a stock good value
    assert out["LOSS"]["factors"]["value"]["grade"] is None and out["LOSS"]["quant"] is not None
    assert 1 <= out["BAD"]["quant"] <= 5


def test_too_little_data_gives_no_quant():
    out = ratings.grade_universe({"X": {"risk_score": 5}, "Y": {"risk_score": 3}})
    assert out["X"]["quant"] is None and out["X"]["label"] is None


def test_weights_cover_every_factor():
    assert set(ratings.WEIGHTS) == set(ratings.FACTORS)
    assert abs(sum(ratings.WEIGHTS.values()) - 1) < 1e-9


def test_rising_estimates_and_low_short_interest_grade_better():
    up = {"eps_rev_30d": 0.05, "eps_rev_90d": 0.10, "eps_rev_breadth": 0.8, "short_pct_float": 0.01}
    down = {"eps_rev_30d": -0.04, "eps_rev_90d": -0.2, "eps_rev_breadth": -1.0, "short_pct_float": 0.25}
    out = ratings.grade_universe({"UP": up, "DOWN": down})
    assert out["UP"]["factors"]["revisions"]["grade"] == "A+" and out["DOWN"]["factors"]["revisions"]["grade"] == "F"
    assert out["UP"]["factors"]["safety"]["score"] > out["DOWN"]["factors"]["safety"]["score"]


def test_sector_relative_grades():
    # 8 tech stocks with high P/E and 8 energy stocks with low P/E: each is graded against its own sector
    tech = {f"T{i}": {"forward_pe": 30 + i} for i in range(8)}
    energy = {f"E{i}": {"forward_pe": 8 + i} for i in range(8)}
    small = {"B0": {"forward_pe": 5}, "B1": {"forward_pe": 50}}       # a 2-stock sector: graded vs everyone
    groups = {t: "Technology" for t in tech} | {t: "Energy" for t in energy} | {"B0": "Banks", "B1": "Banks"}
    out = ratings.grade_universe(tech | energy | small, groups)
    # the cheapest tech stock and the cheapest energy stock both get the top value score in their sector
    assert out["T0"]["factors"]["value"]["score"] == out["E0"]["factors"]["value"]["score"] == 100
    assert out["T7"]["factors"]["value"]["score"] == out["E7"]["factors"]["value"]["score"] == 0
    assert out["T0"]["peer_group"] == "Technology" and out["T0"]["peers"] == 8
    # B0 is the cheapest of all 18, B1 the dearest: ranked against the whole list
    assert out["B0"]["factors"]["value"]["score"] == 100 and out["B1"]["factors"]["value"]["score"] == 0
    assert out["B0"]["peer_group"] is None and out["B0"]["peers"] == 18
    # without groups, everything is graded against the whole list
    flat = ratings.grade_universe(tech | energy | small)
    assert flat["T0"]["factors"]["value"]["score"] < 100 and flat["T0"]["peer_group"] is None


def test_sector_falls_back_per_metric_when_few_report_it():
    # 8 stocks in a sector but only 2 report PEG: PEG is ranked against everyone, P/E within the sector
    sec = {f"S{i}": {"forward_pe": 10 + i, **({"peg": 1 + i} if i < 2 else {})} for i in range(8)}
    other = {f"O{i}": {"forward_pe": 50 + i, "peg": 3 + i} for i in range(4)}
    out = ratings.grade_universe(sec | other, {t: "Sec" for t in sec} | {t: "Other" for t in other})
    assert out["S0"]["factors"]["value"]["metrics_used"] == 2 and out["S0"]["factors"]["value"]["score"] == 100
