"""Keep the site's daytime prices fresh for a whole trading day.

    python -m pipeline.daytime out/quotes.json --minutes 335

GitHub's timer often starts jobs late and sometimes not at all, so .github/workflows/quotes.yml doesn't ask it for a
start every few minutes. One run starts in the morning, waits for the market to open and then fetches prices every
5 minutes until it shuts. Later starts are spares: they stop at once if an earlier run is still going, and carry on for
the rest of the day if it isn't. GitHub stops any job after 6 hours, so the workflow runs this twice in a row.

Each new set of prices replaces the only file on the repository's "quotes" branch, where the site's pages pick it up
(site/js/live.js).
"""

import argparse
import json
import os
import subprocess
import sys
import time
from datetime import datetime, time as clock
from pathlib import Path

from . import quotes
from .quotes import NY

EVERY = 5 * 60                  # seconds between fetches
OPENS = clock(9, 32)            # the first trades are in
NO_TRADES = clock(10, 15)       # nothing traded by now: it's a holiday
GIVE_UP = clock(16, 45)         # the closing prices should be long in


def wait(now: datetime, snap: dict | None) -> float | None:
    """Seconds until the next fetch, given what the last one brought (None: nothing usable, or not fetched yet).
    None when the day is over."""
    if now.weekday() > 4 or now.time() >= GIVE_UP:
        return None
    if now.time() < OPENS:
        return (datetime.combine(now.date(), OPENS, NY) - now).total_seconds()
    if snap:
        today = snap["day"] == now.date().isoformat()
        if (today and not snap["open"]) or (not today and now.time() >= NO_TRADES):
            return None
    return EVERY


def earlier_run() -> bool:
    """Whether a run that started before this one is still going. False if GitHub doesn't say."""
    repo, me = os.environ.get("GITHUB_REPOSITORY"), int(os.environ.get("GITHUB_RUN_ID") or 0)
    if not repo or not me:
        return False
    try:
        got = subprocess.run(["gh", "api", f"repos/{repo}/actions/workflows/quotes.yml/runs?per_page=30"],
                             capture_output=True, text=True, timeout=60, check=True)
        return any(r["id"] < me and r["status"] != "completed" for r in json.loads(got.stdout)["workflow_runs"])
    except (OSError, subprocess.SubprocessError, ValueError, KeyError) as e:
        print(f"Couldn't look for other runs ({e}); carrying on.", file=sys.stderr, flush=True)
        return False


def publish(path: Path) -> None:
    """Make `path` the only file, in the only commit, of the "quotes" branch."""
    def git(*args: str, **kw) -> str:
        return subprocess.run(["git", *args], capture_output=True, text=True, timeout=120, check=True, **kw).stdout.strip()

    blob = git("hash-object", "-w", str(path))
    tree = git("mktree", input=f"100644 blob {blob}\tquotes.json\n")
    commit = git("-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                 "commit-tree", tree, "-m", "Latest prices")
    git("push", "-q", "--force", "origin", f"{commit}:refs/heads/quotes")


def run(out: Path, minutes: float, now=lambda: datetime.now(NY), sleep=time.sleep, fetch=quotes.update, send=publish,
        others=earlier_run) -> int:
    """Fetch and publish until the market shuts or the time is up. Returns how many times it published."""
    start, sent, last = now(), 0, None
    if others():
        print("An earlier run is still going, so this one can stop.", flush=True)
        return 0
    while True:
        began, snap = now(), None
        if began.weekday() < 5 and began.time() < OPENS:
            print(f"Waiting for the market to open (it's {began:%H:%M} in New York).", flush=True)
        else:
            try:
                snap = fetch(out, began)
                if snap and snap != last:
                    send(out)
                    sent, last = sent + 1, snap
            except (OSError, subprocess.SubprocessError, ValueError) as e:      # one bad round mustn't end the day
                print(f"::warning::This round failed: {e} {getattr(e, 'stderr', None) or ''}", flush=True)
        pause = wait(now(), snap)
        if pause is None:
            print("The market is shut. Done for the day.", flush=True)
            return sent
        if pause == EVERY:
            pause = max(5.0, EVERY - (now() - began).total_seconds())
        if (now() - start).total_seconds() + pause > minutes * 60:
            print("Time is up for this part.", flush=True)
            return sent
        sleep(pause)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("out", type=Path)
    ap.add_argument("--minutes", type=float, default=335, help="stop after this long")
    a = ap.parse_args(argv)
    run(a.out, a.minutes)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
