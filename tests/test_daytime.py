"""The all-day price job (pipeline/daytime.py). Run with: python -m pytest"""
import json
import subprocess
from datetime import datetime, timedelta

import pytest

from pipeline import daytime as D


class Day:
    """A made-up New York day: a clock that only moves when the job sleeps, and a market with an opening and a close."""

    def __init__(self, start, shuts=(16, 0), holiday=False, day=23):
        self.t = datetime(2026, 12, day, *start, tzinfo=D.NY)
        self.shut = self.t.replace(hour=shuts[0], minute=shuts[1])
        self.holiday, self.fetched, self.sent, self.fail = holiday, [], [], set()

    def now(self):
        return self.t

    def sleep(self, s):
        assert s > 0
        self.t += timedelta(seconds=s)

    def fetch(self, out, now):
        self.fetched.append(now)
        self.t += timedelta(seconds=4)
        if len(self.fetched) in self.fail:
            return None
        if self.holiday:
            return {"day": "2026-12-22", "at": "2026-12-22T16:00-05:00", "open": False}
        last = min(now, self.shut)
        over = now > self.shut + timedelta(minutes=0 if self.shut.hour == 16 else 30)
        return {"day": now.date().isoformat(), "at": last.isoformat(timespec="minutes"), "open": not over}

    def go(self, minutes=335, others=lambda: False):
        return D.run(None, minutes, self.now, self.sleep, self.fetch, lambda out: self.sent.append(self.t), others)


def test_a_full_day_in_two_parts():
    d = Day((8, 52))
    d.go()
    assert d.fetched[0].strftime("%H:%M") == "09:32"                      # it waited for the open
    assert d.t.hour == 14                                                 # GitHub's limit is near
    d.go()
    gaps = [(b - a).total_seconds() for a, b in zip(d.fetched, d.fetched[1:])]
    assert max(gaps) <= 300 and sorted(gaps)[1] >= 299                 # every 5 minutes, but for the handover
    assert d.sent[-1].strftime("%H:%M") >= "16:00" and d.t.strftime("%H:%M") < "16:10"     # the closing prices went out
    fetched = len(d.fetched)
    d.go()                                                                # a late spare: one look, and done
    assert len(d.fetched) == fetched + 1


def test_short_days_holidays_and_weekends_end_early():
    short = Day((9, 0), shuts=(13, 0), day=24)
    short.go()
    assert short.t.strftime("%H:%M") < "13:45"
    off = Day((9, 0), holiday=True, day=25)
    assert off.go() == 1 and off.t.strftime("%H:%M") < "10:25"
    weekend = Day((11, 0), holiday=True, day=26)
    weekend.go()
    assert len(weekend.fetched) == 1


def test_a_spare_stops_if_an_earlier_run_is_going():
    d = Day((10, 0))
    assert d.go(others=lambda: True) == 0 and not d.fetched


def test_a_run_started_at_night_does_not_wait_for_morning():
    d = Day((1, 0))
    assert d.go() == 0 and d.t.hour == 1


def test_one_bad_round_does_not_end_the_day():
    d = Day((15, 30))
    d.fail = {2}
    sent = []

    def send(out):
        sent.append(d.t)
        if len(sent) == 2:
            raise subprocess.CalledProcessError(1, "git push", stderr="refused")

    D.run(None, 335, d.now, d.sleep, d.fetch, send, lambda: False)
    assert len(d.fetched) >= 7 and len(sent) == len(d.fetched) - 1


def test_earlier_runs(monkeypatch):
    runs = [{"id": 5, "status": "in_progress"}, {"id": 3, "status": "completed"}]
    monkeypatch.setenv("GITHUB_REPOSITORY", "a/b")
    monkeypatch.setattr(D.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, 0, json.dumps({"workflow_runs": runs}), ""))
    for me, busy in ((9, True), (5, False), (4, False)):
        monkeypatch.setenv("GITHUB_RUN_ID", str(me))
        assert D.earlier_run() is busy
    monkeypatch.setattr(D.subprocess, "run", lambda *a, **k: (_ for _ in ()).throw(OSError("no gh")))
    monkeypatch.setenv("GITHUB_RUN_ID", "9")
    assert D.earlier_run() is False


def test_publish_keeps_one_file_in_one_commit(tmp_path, monkeypatch):
    git = lambda *a, cwd: subprocess.run(["git", *a], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()
    (tmp_path / "work").mkdir()
    git("init", "-q", "--bare", "remote.git", cwd=tmp_path)
    git("init", "-q", cwd=tmp_path / "work")
    git("remote", "add", "origin", "../remote.git", cwd=tmp_path / "work")
    monkeypatch.chdir(tmp_path / "work")
    for text in ('{"at":1}', '{"at":2}'):
        (tmp_path / "work" / "quotes.json").write_text(text)
        D.publish(tmp_path / "work" / "quotes.json")
        assert git("show", "quotes:quotes.json", cwd=tmp_path / "remote.git") == text
    assert git("rev-list", "--count", "quotes", cwd=tmp_path / "remote.git") == "1"
    assert git("ls-tree", "--name-only", "quotes", cwd=tmp_path / "remote.git") == "quotes.json"
    with pytest.raises(subprocess.CalledProcessError):
        git("remote", "set-url", "origin", "../gone.git", cwd=tmp_path / "work")
        D.publish(tmp_path / "work" / "quotes.json")
