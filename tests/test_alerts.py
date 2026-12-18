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


def _f(week, **kw):
    return {"eps_rev_7d": week, "eps_estimate": 4.2, "eps_period": "next fiscal year",
            "eps_up_7d": 1, "eps_down_7d": 6, **kw}


def test_estimate_cut_raises_one_alert():
    [e] = alerts.estimate_events(_f(-0.031), "2026-12-18", [])
    assert e["type"] == "estimate" and e["date"] == "2026-12-18" and e["severity"] == "serious"
    assert e["title"] == "Earnings estimate down 3.1%" and "$4.20" in e["detail"] and "6 down, 1 up" in e["detail"]
    assert "dropped coverage" not in e["detail"]
    [e] = alerts.estimate_events(_f(-0.15, eps_down_7d=0), "2026-12-18", [])
    assert "0 down, 1 up" in e["detail"] and "dropped coverage" in e["detail"]
    assert alerts.estimate_events(_f(-0.08), "2026-12-18", [])[0]["severity"] == "critical"
    assert alerts.estimate_events(_f(-0.01), "2026-12-18", []) == []     # below the threshold
    assert alerts.estimate_events(_f(0.015), "2026-12-18", []) == []     # a small raise
    assert alerts.estimate_events({}, "2026-12-18", []) == []            # no estimate data


def test_estimate_alerts_carry_over_without_repeating():
    old = alerts.estimate_events(_f(-0.03), "2026-12-14", [])
    noise = [{"date": "2026-12-15", "type": "move", "title": "x"}]       # price alerts are rebuilt, not carried
    # three days later the weekly change still shows the cut: keep the old alert, don't add another
    assert alerts.estimate_events(_f(-0.03), "2026-12-17", old + noise) == old
    # a week on, a new cut gets its own alert and the old one is kept
    later = alerts.estimate_events(_f(-0.04), "2026-12-21", old)
    assert [e["date"] for e in later] == ["2026-12-21", "2026-12-14"]
    # a rebuild on the same day replaces that day's alert rather than duplicating it
    again = alerts.estimate_events(_f(-0.05), "2026-12-21", later)
    assert [e["date"] for e in again] == ["2026-12-21", "2026-12-14"] and again[0]["severity"] == "critical"
    # alerts older than 30 days drop off
    assert alerts.estimate_events(_f(0.0), "2027-01-22", later) == []


def test_estimate_alert_for_a_loss_maker():
    [e] = alerts.estimate_events(_f(-0.04, eps_estimate=-1.17, eps_up_7d=None), "2026-12-18", [])
    assert "-$1.17 (a loss)" in e["detail"] and "revising" not in e["detail"]


def test_estimate_raise_alert():
    [e] = alerts.estimate_events(_f(0.064, eps_up_7d=5, eps_down_7d=0), "2026-12-18", [])
    assert e["type"] == "estimate_up" and e["severity"] == "good"
    assert e["title"] == "Earnings estimate up 6.4%" and "rose to $4.20" in e["detail"] and "0 down, 5 up" in e["detail"]
    assert "dropped coverage" not in e["detail"]
    [e] = alerts.estimate_events(_f(0.03, eps_up_7d=0, eps_down_7d=0), "2026-12-18", [])
    assert "With no reported raises" in e["detail"]
    # a smaller expected loss is a raise
    [e] = alerts.estimate_events(_f(0.1, eps_estimate=-0.9), "2026-12-18", [])
    assert e["type"] == "estimate_up" and "-$0.90 (a loss)" in e["detail"]


def test_cuts_and_raises_are_tracked_separately():
    cut = alerts.estimate_events(_f(-0.03), "2026-12-14", [])
    # a raise three days after a cut still gets its own alert
    both = alerts.estimate_events(_f(0.04), "2026-12-17", cut)
    assert [(e["date"], e["type"]) for e in both] == [("2026-12-17", "estimate_up"), ("2026-12-14", "estimate")]
    # but another raise the next day doesn't repeat it
    assert alerts.estimate_events(_f(0.04), "2026-12-18", both) == both


def test_estimate_alert_shows_before_and_after():
    [e] = alerts.estimate_events(_f(1.9, eps_estimate=0.29, eps_estimate_7d=0.1), "2026-12-18", [])
    assert "rose to $0.29 from $0.10 over the past week" in e["detail"]
    [e] = alerts.estimate_events(_f(-0.2, eps_estimate=-1.2, eps_estimate_7d=-1.0), "2026-12-18", [])
    assert "fell to -$1.20 from -$1.00 (a loss)" in e["detail"]
