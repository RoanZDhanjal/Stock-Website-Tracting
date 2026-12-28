"""Daytime prices (pipeline/quotes.py). Run with: python -m pytest"""
import json
from datetime import datetime

from pipeline import quotes as Q


def at(h, m, day=23):
    return datetime(2026, 12, day, h, m, tzinfo=Q.NY)


def answer(points, before=100.0):
    return {"timestamp": [int(t.timestamp()) for t, _ in points], "close": [p for _, p in points], "previousClose": before}


def test_snapshot_takes_the_latest_price_of_the_latest_day():
    got = Q.snapshot({
        "NVDA": answer([(at(14, 40), 109.0), (at(14, 45), 110.0), (at(14, 46), None)]),     # Yahoo leaves gaps
        "KO": answer([(at(14, 41), 60.123456)], 60.0),
        "HALT": answer([(at(15, 0, day=22), 5.0)]),                                         # no trade today
        "NEW": {"timestamp": [int(at(14, 45).timestamp())], "close": [20.0]},               # no previous close
    }, at(14, 58))
    assert got == {"at": "2026-12-23T14:45-05:00", "day": "2026-12-23", "open": True,
                   "q": {"KO": [60.1235, 60.0], "NVDA": [110.0, 100.0]}}
    assert Q.snapshot({}, at(12, 0))["q"] == {}


def test_when_the_market_is_shut():
    assert not Q.is_open(at(16, 0), at(16, 1))
    assert Q.is_open(at(15, 55), at(16, 20))        # the closing price isn't in yet
    assert Q.is_open(at(11, 0), at(11, 50))         # an old price is an old price, not a close
    assert Q.is_open(at(13, 0), at(13, 10))
    assert not Q.is_open(at(13, 0), at(13, 45))     # a short day


def test_doubtful_prices_are_not_published(tmp_path, monkeypatch, capsys):
    out = tmp_path / "q" / "quotes.json"
    names = [f"S{k}" for k in range(10)]
    monkeypatch.setattr(Q, "symbols", lambda: names)
    now = datetime.now(Q.NY)
    for known, price, ok in ((7, 101.0, False), (10, 130.0, False), (9, 101.0, True)):
        monkeypatch.setattr(Q, "many", lambda *a, known=known, price=price: {s: answer([(now, price)]) for s in names[:known]})
        assert bool(Q.update(out, now)) == ok
        assert out.exists() == ok
    assert len(json.loads(out.read_text())["q"]) == 9
    assert capsys.readouterr().out.count("not updated") == 2


def test_todays_price_is_not_a_close_until_the_market_shuts(monkeypatch):
    monkeypatch.setattr(Q, "many", lambda *a: {"NVDA": answer([(at(9, 30, day=22), 100.0), (at(9, 30), 110.0)])})
    assert Q.daily_closes(["NVDA"], now=at(11, 0))["NVDA"] == (["2026-12-22"], [100.0])
    assert Q.daily_closes(["NVDA"], now=at(16, 30))["NVDA"] == (["2026-12-22", "2026-12-23"], [100.0, 110.0])
