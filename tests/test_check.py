import json
from datetime import date

from pipeline import check

TODAY = date(2026, 12, 23)


def _summary(n=40, as_of="2026-12-23", **over):
    row = {"price": 100.0, "change_1d": 0.01, "market_cap": 1e9, "forward_pe": 20.0, "revenue_growth": 0.1,
           "analyst_upside": 0.2, "risk_score": 5.0, "signal": "WAIT", "quant": 3.0} | over
    return {"as_of": as_of, "benchmarks": [{"price": 1.0}] * 4, "stocks": [{"ticker": f"T{i}", **row} for i in range(n)]}


def test_normal_day_passes():
    assert check.stock_problems(_summary(), _summary(as_of="2026-12-22", price=98.0), TODAY) == []
    assert check.stock_problems(_summary(), None, TODAY) == []


def test_wrong_looking_stock_data_is_stopped():
    old = _summary(as_of="2026-12-22")
    for bad, word in [({"stocks": []}, "no stocks"), (_summary(as_of="2026-12-10"), "days old"), (_summary(n=20), "still there"),
                      (_summary(as_of="2026-12-21"), "older than"), (_summary(price=1000.0), "times the published"),
                      (_summary(change_1d=0.9), "moved over 40%"), (_summary(market_cap=None), "'market_cap' is filled")]:
        assert any(word in p for p in check.stock_problems(bad, old, TODAY)), word


def test_side_files():
    full = {"trades": [{"r": 0.1}] * 100}
    assert check.side_problem("congress.json", full, full) is None
    assert "missing" in check.side_problem("congress.json", None, full)
    assert "down from" in check.side_problem("congress.json", {"trades": [{"r": 0.1}] * 30}, full)
    assert "returns on 0%" in check.side_problem("congress.json", {"trades": [{"r": None}] * 100}, full)


def test_a_bad_side_file_is_replaced_and_does_not_stop_the_prices(tmp_path, monkeypatch, capsys):
    good = {"congress.json": {"trades": [{"r": 0.1}] * 100}, "funds.json": {"funds": [1]}, "topfunds.json": {"ranked": [1]},
            "summary.json": _summary(as_of=date.today().isoformat())}
    monkeypatch.setattr(check, "live", lambda name: json.dumps(good[name]).encode())
    for name, d in good.items():
        (tmp_path / name).write_text(json.dumps(d if name != "congress.json" else {"trades": []}))
    assert check.main(tmp_path) == 0
    assert len(json.loads((tmp_path / "congress.json").read_text())["trades"]) == 100
    (tmp_path / "summary.json").write_text(json.dumps(_summary(price=5000.0, as_of=date.today().isoformat())))
    assert check.main(tmp_path) == 1
    assert "Not published" in capsys.readouterr().out
