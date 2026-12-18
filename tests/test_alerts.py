import numpy as np
import pandas as pd

from pipeline import alerts, build


def series(values):
    idx = pd.bdate_range("2024-01-01", periods=len(values))
    return pd.Series(np.asarray(values, dtype=float), index=idx)


def test_history_covers_last_days_and_needs_enough_data():
    p = series(np.linspace(100, 200, 300))
    hist = alerts.signal_history(p, 30)
    assert len(hist) == 30 and hist[-1]["date"] == p.index[-1].strftime("%Y-%m-%d")
    assert all(h["action"] for h in hist)
    assert alerts.signal_history(series(np.linspace(100, 200, 205))) == []   # too short for a 200-day average


def test_downtrend_turning_up_gives_crosses_and_signal_change():
    # a long slide, then a strong rally: price crosses the 200-day, later the 50-day follows (golden cross)
    p = series(np.r_[np.linspace(200, 100, 260), np.linspace(100, 190, 90)])
    hist = alerts.signal_history(p, 90)
    ev = alerts.events(p, hist)
    titles = {e["title"] for e in ev}
    assert "Golden cross" in titles
    assert "Back above the 200-day average" in titles
    assert any(e["type"] == "signal" for e in ev)
    assert [e["date"] for e in ev] == sorted((e["date"] for e in ev), reverse=True)
    assert hist[0]["action"] == "AVOID / REDUCE" and hist[-1]["action"] != "AVOID / REDUCE"


def test_big_move_and_52_week_high():
    vals = list(np.linspace(100, 150, 300)) + [160.0]   # +6.7% jump to a new high on the last day
    p = series(vals)
    ev = alerts.events(p, alerts.signal_history(p, 5))
    last = [e for e in ev if e["date"] == p.index[-1].strftime("%Y-%m-%d")]
    kinds = {e["type"] for e in last}
    assert {"move", "high"} <= kinds
    move = next(e for e in last if e["type"] == "move")
    assert move["severity"] == "good" and move["title"] == "Jumped 6.7% in a day"


def test_insider_events_only_recent_buys():
    ins = {"recent": [
        {"date": "2026-12-10", "insider": "A", "position": "CEO", "kind": "Buy", "shares": 10, "value": 5000},
        {"date": "2026-12-11", "insider": "B", "position": "", "kind": "Sell", "shares": 10, "value": 5000},
        {"date": "2026-10-01", "insider": "C", "position": "CFO", "kind": "Buy", "shares": 10, "value": None},
    ]}
    ev = alerts.insider_events(ins, "2026-11-20")
    assert len(ev) == 1 and "$5,000" in ev[0]["detail"]


def test_signal_since():
    hist = [{"date": f"2026-12-{d:02d}", "action": a} for d, a in
            [(1, "WAIT"), (2, "WAIT"), (3, "BUY / HOLD"), (4, "BUY / HOLD")]]
    assert build.signal_since(hist) == ("WAIT", "2026-12-03")
    assert build.signal_since(hist[:2]) == (None, "2026-12-01")
    assert build.signal_since([]) == (None, None)


def test_feed_keeps_recent_days_newest_first():
    hist = [{"date": f"2026-12-{d:02d}", "action": "WAIT", "rsi": 50} for d in range(1, 31)]
    mk = lambda d, sev: {"date": d, "type": "move", "severity": sev, "title": "", "detail": ""}
    stocks = [{"ticker": "AAA", "sheet": {"company": "A", "category": "X"}, "signal_history": hist,
               "alerts": [mk("2026-12-30", "good"), mk("2026-12-30", "critical"), mk("2026-12-02", "good")]}]
    feed = build.alert_feed(stocks, days=20)
    assert [e["severity"] for e in feed] == ["critical", "good"]       # the Dec 2 event is too old
    assert feed[0]["ticker"] == "AAA" and feed[0]["company"] == "A"
