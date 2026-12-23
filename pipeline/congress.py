"""Stock trades by members of Congress, read from the official disclosures.

    python -m pipeline.congress             # refresh site/data/congress.json
    python -m pipeline.congress --reparse   # read every filing again, ignoring the cache

Members of Congress must report each trade over $1,000 within 45 days (the STOCK Act).
  House:  disclosures-clerk.house.gov publishes a yearly index of filings and one PDF per
          Periodic Transaction Report. Most are typed into the Clerk's website and come out as
          text PDFs; some are paper forms scanned to images. Scans in the common grid layout
          (Ro Khanna's family-trust reports, for one) are read with OCR (tesseract), the rest are
          linked as "paper filing".
  Senate: efdsearch.senate.gov lists reports and shows each electronic one as an HTML table.
Parties come from the unitedstates/congress-legislators project.

Each filing is read once: the last published congress.json (in the checkout, and the live site's
copy) is the cache, so a daily build only downloads the filings that are new.
Needs `pdftotext` and `pdfimages` (poppler-utils) and `tesseract` on the PATH; without them the
filings that need them are skipped and tried again on the next build.
"""

from __future__ import annotations

import argparse
import csv
import difflib
import html as htmllib
import http.cookiejar
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "data" / "congress.json"
SITE_URL = os.environ.get("STOCKSCOPE_SITE_URL", "https://roanzdhanjal.github.io/Stock-Website-Tracting").rstrip("/")
UA = os.environ.get("SEC_USER_AGENT") or "StockScope research-site contact@example.com"

HOUSE = "https://disclosures-clerk.house.gov/public_disc"
HOUSE_INDEX = HOUSE + "/financial-pdfs/{year}FD.zip"
HOUSE_PTR = HOUSE + "/ptr-pdfs/{year}/{doc}.pdf"
SENATE = "https://efdsearch.senate.gov"
LEGISLATORS = "https://raw.githubusercontent.com/unitedstates/congress-legislators/gh-pages/legislators-current.json"
LEGISLATORS_PAST = "https://raw.githubusercontent.com/unitedstates/congress-legislators/gh-pages/legislators-historical.json"
SEC_TICKERS = "https://www.sec.gov/files/company_tickers.json"

WINDOW_DAYS = 365        # filings from the last year
# Members whose scanned forms can't be read reliably: their filings are linked, and no trades are shown.
HELD: set[str] = set()    # none now
PARSER = 4               # bump to read every cached filing again after a parser change
# Members whose trades get their own section on the page.
FEATURED = {
    "P000197": "Trades are her husband Paul Pelosi's.",
    "K000389": "Trades are mostly by family trusts for his children.",
}

OWNER = {"SP": "spouse", "JT": "joint", "DC": "child", "": "self",
         "self": "self", "spouse": "spouse", "joint": "joint", "child": "child", "dependent": "child"}
HOUSE_KIND = {"ST": "stock", "OP": "option", "EF": "fund", "MF": "fund", "GS": "bond", "CS": "bond",
              "AB": "other", "OT": "other", "RP": "other", "HN": "other", "PS": "stock", "OI": "other"}
# The amount bands of the disclosure forms, in order.
BANDS = [(1001, 15000), (15001, 50000), (50001, 100000), (100001, 250000), (250001, 500000),
         (500001, 1000000), (1000001, 5000000), (5000001, 25000000), (25000001, 50000000), (50000001, None)]
SCAN_BANDS = BANDS + [(1000001, None)]      # paper forms add "over $1,000,000" for a spouse's or child's asset


# ---------- network ----------

def _open(req, opener=None, timeout=40, tries=3):
    last = None
    for i in range(tries):
        try:
            with (opener.open if opener else urllib.request.urlopen)(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                raise
            last = e
        except Exception as e:  # timeouts, resets
            last = e
        time.sleep(1.5 * (i + 1))
    raise last


def get(url: str, opener=None, data: dict | None = None, headers: dict | None = None, timeout=40) -> bytes:
    body = urllib.parse.urlencode(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, headers={"User-Agent": UA, **(headers or {})})
    return _open(req, opener, timeout)


# ---------- small helpers ----------

def iso(s: str, fmt: str = "%m/%d/%Y") -> str | None:
    try:
        return datetime.strptime(s.strip(), fmt).date().isoformat()
    except ValueError:
        return None


def money(s: str) -> int | None:
    m = re.search(r"\$\s*([\d,]+)(?:\.\d+)?", s or "")
    return int(m.group(1).replace(",", "")) if m else None


def amount_range(s: str) -> tuple[int | None, int | None]:
    """'$1,001 - $15,000' -> (1001, 15000); 'Over $50,000,000' -> (50000001, None); '$15.00' -> (15, 15)."""
    s = (s or "").replace("\n", " ")
    nums = [int(x.replace(",", "")) for x in re.findall(r"\$\s*([\d,]+)", s)]
    if not nums:
        return None, None
    if re.search(r"\bover\b", s, re.I):
        return nums[-1] + 1, None
    if len(nums) == 1:
        return (nums[0], None) if re.search(r"-\s*$", s.strip()) else (nums[0], nums[0])
    return nums[0], nums[1]


def side(kind: str) -> str:
    k = kind.strip().lower()
    if k in ("p", "purchase"):
        return "buy"
    if "partial" in k:
        return "sell_part"
    if k in ("s", "sale", "sale (full)") or k.startswith("s"):
        return "sell"
    if k in ("e", "exchange") or k.startswith("e"):
        return "exchange"
    return k


# ---------- House: electronic (text) filings ----------

_ROW = re.compile(
    r"^\s*(?:(?P<owner>SP|JT|DC)\s+)?(?P<asset>\S.*?)\s+(?P<type>S \(partial\)|P|S|E)\s+"
    r"(?P<date>\d{2}/\d{2}/\d{4})\s+(?P<notified>\d{2}/\d{2}/\d{4})\s+(?P<amount>\$[\d,.]+(?:\s*-\s*(?:\$[\d,]+)?)?|Over \$[\d,]+|Spouse/DC Over \$[\d,]+)")
_HEADER_WORDS = {"ID", "Owner", "Asset", "Transaction", "Type", "Date", "Notification", "Amount", "Cap.",
                 "Gains", ">", "$200?"}


def _left(line: str) -> str:
    """The asset-column part of a continuation line: text before the first wide gap."""
    return re.split(r"\s{3,}", line.strip())[0] if line.strip() else ""


def parse_house_text(text: str) -> list[dict]:
    """Transactions from `pdftotext -layout` output of an electronic House PTR."""
    trades: list[dict] = []
    cur = None
    in_desc = False
    for raw in text.splitlines():
        line = raw.rstrip()
        s = line.strip()
        if not s:
            continue
        if s.startswith("* For the complete list") or s.startswith("I CERTIFY") or s.startswith("Digitally Signed"):
            cur, in_desc = None, False
            continue
        if set(s.split()) <= _HEADER_WORDS:      # the column headings, repeated on each page
            continue
        m = _ROW.match(line)
        if m:
            lo, hi = amount_range(m["amount"])
            cur = {"owner": OWNER[m["owner"] or ""], "asset": m["asset"].strip(), "type": side(m["type"]),
                   "date": iso(m["date"]), "notified": iso(m["notified"]), "lo": lo, "hi": hi,
                   "open_amount": hi is None and lo is not None and not re.search(r"over", m["amount"], re.I),
                   "note": ""}
            trades.append(cur)
            in_desc = False
            continue
        if cur is None:
            continue
        if re.match(r"^(F\s+S|S\s+O|L\s*:|C\s*:|F\s*S\s*:)", s) or re.match(r"^[FLSC]\s{2,}\S*\s*:", s):
            in_desc = False
            continue
        if re.match(r"^D\s+:", s) or re.match(r"^D\s*:", s):
            cur["note"] = s.split(":", 1)[1].strip()
            in_desc = True
            continue
        if in_desc:
            cur["note"] = (cur["note"] + " " + s).strip()
            continue
        # continuation of the asset name, maybe with the top of the amount band on the right
        part = _left(line)
        if part and not part.startswith("$"):
            cur["asset"] = (cur["asset"] + " " + part).strip()
        if cur.get("open_amount"):
            hi = re.findall(r"\$([\d,]+)", line)
            if hi:
                cur["hi"] = int(hi[-1].replace(",", ""))
                cur["open_amount"] = False
    for t in trades:
        t.pop("open_amount", None)
        a = t["asset"]
        code = re.findall(r"\[([A-Z]{2})\]", a)
        tick = re.findall(r"\(([A-Z][A-Z0-9.\-]{0,9})\)", a)
        t["code"] = code[-1] if code else ""
        t["ticker"] = tick[-1].replace(".", "-") if tick else None
        name = re.sub(r"\s*\[[A-Z]{2}\]\s*", " ", a)
        name = re.sub(r"\s*\(([A-Z][A-Z0-9.\-]{0,9})\)\s*", " ", name)
        t["asset"] = re.sub(r"\s+", " ", name).strip(" -")
        t["kind"] = HOUSE_KIND.get(t["code"], "other")
        if t["kind"] == "other" and t["ticker"]:
            t["kind"] = "stock"
        t["note"] = t["note"][:220]
    return trades


# ---------- House: scanned forms (OCR) ----------

def _runs(mask, gap: int):
    """Group the indexes where mask is true into (start, end) runs, joining gaps up to `gap`."""
    import numpy as np
    out: list[list[int]] = []
    for i in np.where(mask)[0]:
        if out and i - out[-1][1] <= gap:
            out[-1][1] = int(i)
        else:
            out.append([int(i), int(i)])
    return out


def _mark(cell, least: int = 8) -> int:
    """Ink of an "x" in a checkbox cell, or 0.

    Bits of the grid lines are left out first (rows or columns mostly inked). What's left counts
    only if it looks like a hand-sized x: thin strokes (at most 12 pixels of ink a row) over at least
    `least` rows and columns. Dashes left over from a skewed line are wide and flat, so they don't count."""
    import numpy as np
    if cell.size == 0:
        return 0
    cell = cell[np.ix_(cell.mean(1) < 0.5, cell.mean(0) < 0.5)]
    per_row = cell.sum(1)
    thin = (per_row >= 1) & (per_row <= 12)
    if thin.sum() < least:
        return 0
    strokes = cell[thin]
    if (strokes.sum(0) > 0).sum() < least:
        return 0
    return int(strokes.sum())


# Where things are on the two printed forms: which columns hold the type boxes, the partial-sale box,
# the two dates and the first of eleven amount boxes (ten bands, then "spouse/child, over $1M").
GRID = {"kinds": {2: "buy", 3: "sell", 4: "exchange"}, "partial": 6, "dates": (7, 8), "amounts": 9, "margin": 7}
FORM = {"kinds": {2: "buy", 3: "sell", 4: "exchange"}, "partial": None, "dates": (5, 6), "amounts": 7, "margin": 4}
# The 19 column lines of FORM, as fractions of the table's width (every page prints them the same way).
FORM_LINES = (0, .0629, .5147, .5388, .5608, .5881, .6771, .7526, .7746, .7977, .8197, .8428, .8648, .8878,
              .9099, .9329, .9549, .9780, 1)


def form_rows(ink) -> list[dict]:
    """Rows of the typed 18-column form (Michael McCaul's), or [] when the page isn't one.

    Its printed table never varies, so the known column lines are slid and stretched until they land on
    the page's own. They must all land: other forms match a third of them at best."""
    import numpy as np
    H, W = ink.shape
    dark = np.where(ink[:, int(W * .1):int(W * .9)].mean(1) > 0.5)[0]
    if len(dark) < 5:
        return []
    tall = [i for i, d in enumerate(np.diff(dark)) if d > 200]     # the column headings
    if not tall:
        return []
    top, bottom = int(dark[tall[-1] + 1]), int(dark[-1])
    if bottom - top < 30:
        return []
    wide = ink.copy()
    wide[:, 1:] |= ink[:, :-1]
    wide[:, :-1] |= ink[:, 1:]
    profile = wide[top:bottom].mean(0)
    near = profile.copy()
    for k in range(1, 5):
        near[k:] = np.maximum(near[k:], profile[:-k])
        near[:-k] = np.maximum(near[:-k], profile[k:])
    at = np.array(FORM_LINES)
    best, where = 0.0, None
    for x0 in range(0, int(W * .1), 2):
        for width in range(int(W * .86), min(int(W * .98), W - 1 - x0), 3):
            pos = (x0 + at * width).astype(int)
            fit = float(near[pos].min())
            if fit > best:
                best, where = fit, pos
    if best < 0.75:
        return []
    cols = [int(max(0, x - 5) + np.argmax(profile[max(0, x - 5):x + 6])) for x in where]
    lines = [(a + b) // 2 for a, b in _runs(ink[top - 3:bottom + 4, cols[1]:cols[-1]].mean(1) > 0.5, 4)]
    lines = [top - 3 + y for y in lines]
    gaps = [b - a for a, b in zip(lines, lines[1:]) if 24 <= b - a <= 60]
    if not gaps:
        return []
    pitch = float(np.median(gaps))
    rows = []
    for a, b in zip(lines, lines[1:]):
        n = max(1, round((b - a) / pitch))      # a line the scan lost leaves a double-height row
        for i in range(n):
            y0, y1 = int(a + (b - a) * i / n), int(a + (b - a) * (i + 1) / n)
            if y1 - y0 < 0.6 * pitch:
                continue
            marks = {}
            for k in [*FORM["kinds"], *range(FORM["amounts"], FORM["amounts"] + 11)]:
                n_ink = _mark(ink[y0 + 3:y1 - 2, cols[k] + 4:cols[k + 1] - 3])
                if n_ink > 25:
                    marks[k] = n_ink
            rows.append({"top": y0, "bottom": y1, "cols": cols, "marks": marks, "layout": FORM})
    return rows


def grid_cols(ink) -> list[int] | None:
    """The 21 column lines of the 20-column transaction grid (Ro Khanna's) on one page image (True = ink),
    or None when they can't be made out. Column order: owner, asset, purchase, sale, exchange, capital
    gains, partial, date, date notified, ten amount bands, spouse/child over $1M."""
    import numpy as np
    H, W = ink.shape
    x0, x1 = int(W * 0.06), int(W * 0.95)
    # Row lines are faint, dashed and a little skewed: score each pixel row by its ink in long
    # horizontal runs (15px+, which letters don't make), counting a row and its two neighbours.
    band = ink[:, x0:x1]
    thick = band.copy()
    thick[1:] |= band[:-1]
    thick[:-1] |= band[1:]
    score = np.zeros(H)
    for y in range(H):
        d = np.diff(np.concatenate(([0], thick[y].astype(np.int8), [0])))
        ln = np.where(d == -1)[0] - np.where(d == 1)[0]
        score[y] = ln[ln >= 15].sum() / (x1 - x0)
    lines: list[int] = []
    black: list[tuple[int, int]] = []
    for a, b in _runs(score > 0.3, 6):
        if b - a > 12:            # a black-filled band (section heading): both edges are boundaries
            lines += [a, b]
            black.append((a, b))
        else:
            lines.append((a + b) // 2)
    # fill in a line the scan lost: rows are evenly spaced
    gaps = [b - a for a, b in zip(lines, lines[1:]) if 40 <= b - a <= 90]
    if gaps:
        pitch = float(np.median(gaps))
        filled = lines[:1]
        for a, b in zip(lines, lines[1:]):
            n = round((b - a) / pitch)
            if n >= 2 and abs((b - a) - n * pitch) < 0.25 * pitch and not any(a >= ba and b <= bb for ba, bb in black):
                filled += [int(a + (b - a) * k / n) for k in range(1, n)]
            filled.append(b)
        lines = filled
        if lines and lines[-1] + pitch < H - 5:
            lines.append(int(lines[-1] + pitch))
    bands = [(a, b) for a, b in zip(lines, lines[1:])
             if 30 <= b - a <= 200 and not any(a >= ba and b <= bb for ba, bb in black)]
    if len(bands) < 2:
        return []
    # Column lines, from all the rows together so letters average out and dashed lines still show.
    wide = ink.copy()
    wide[:, 1:] |= ink[:, :-1]
    wide[:, :-1] |= ink[:, 1:]
    stack = np.concatenate([wide[a + 4:b - 3] for a, b in bands])
    cols = [(s0 + e0) // 2 for s0, e0 in _runs(stack.mean(0) > 0.45, 3)]
    if len(cols) != 21:
        # pages with a few long header rows: use the rows whose own lines make 21 columns
        per = [[(s0 + e0) // 2 for s0, e0 in _runs(wide[a + 4:b - 3].mean(0) > 0.6, 3)] for a, b in bands]
        full = [c for c in per if len(c) == 21]
        if len(full) < 2:
            return []
        cols = [int(np.median(c)) for c in zip(*full)]
    return cols


# The same lines as fractions of the way from the asset column's right edge (0) to the table's (1): the
# two ends of the black heading band. Used for a filing when none of its pages show their lines clearly.
GRID_LINES = (-.288, -.2372, 0, .0414, .0664, .1103, .1543, .2092, .2861, .3622, .4106, .4594, .5013, .5422, .5833,
              .6313, .6778, .7317, .8316, .8842, 1)


def black_bands(ink) -> list[tuple[int, int, int, int]]:
    """(left, right, top, bottom) of each black heading band across the grid."""
    H, W = ink.shape
    out = []
    for a, b in _runs(ink[:, int(W * .45):int(W * .9)].mean(1) > 0.93, 2):
        if b - a >= 14:
            x = max(_runs(ink[a + 3:b - 2].mean(0) > 0.8, 12), key=lambda r: r[1] - r[0], default=None)
            if x:
                out.append((x[0], x[1], a, b))
    return out


def grid_rows(ink, cols: list[int], bands: list[tuple] = ()) -> list[dict]:
    """The grid's transactions, found by their printed dates: [{top, bottom, cols, marks: {col: ink}, layout}].

    The lines between rows are often too faint to scan, but every transaction has its two dates on its
    last line of text, so each row runs from below the one before (or a black band) to its own dates."""
    import numpy as np
    c = cols
    dates = _unruled(ink[:, c[7] + 6:c[9] - 5], 40)
    mid = c[8] - c[7] - 6
    dates[:, max(0, mid - 4):mid + 5] = False      # the line between the two dates
    lines = [(a, b) for a, b in _runs(dates.sum(1) >= 6, 3) if 11 <= b - a <= 34]
    # the column headings ("$1,001 - $15,000", "MM/DD/YY") have ink in every amount box; trades start below them
    def boxes(a, b):
        n = 0
        for k in range(9, 19):      # words and figures only: an x has far less ink, and line fragments are long
            box = _unruled(ink[max(0, b - 45):b + 3, c[k] + 6:c[k + 1] - 5], 14)
            n += box.size > 0 and int(box[:, box.mean(0) < 0.5].sum()) > 110
        return n
    heads = [b for a, b in lines if boxes(a, b) >= 4]
    lines = [(a, b) for a, b in lines if not heads or a > heads[-1]]
    gaps = [y1[1] - y0[1] for y0, y1 in zip(lines, lines[1:])]
    pitch = int(np.median(gaps)) if gaps else 56
    rows, above = [], 0
    for a, b in lines:
        start = max([b - max(pitch, 45), above, *(y1 for *_, y1 in bands if y1 <= a)])
        top, bottom = int(start) + 6, min(int(b) + 6, ink.shape[0])
        above = b
        marks = {}
        for k in range(2, 20):
            if k not in (5, 7, 8):
                n = _mark(ink[top:bottom, c[k] + 6:c[k + 1] - 5])
                if n > 35:
                    marks[k] = n
        for group in ((2, 3, 4), range(9, 20)):       # a small faint x, if just one box could hold it
            if not any(k in marks for k in group):
                y0, y1 = int(a) - 6, int(b) + 5       # marks sit on the same line as the dates
                faint = {k: _mark(ink[max(0, y0):y1, c[k] + 6:c[k + 1] - 5], 6) for k in group}
                faint = {k: n for k, n in faint.items() if n >= 18}
                if len(faint) == 1:
                    marks |= faint
        rows.append({"top": top - 4, "bottom": bottom + 2, "cols": c, "marks": marks, "layout": GRID,
                     "date_y": (int(a) - 5, int(b) + 5)})
    return rows


def _complete(rows: list[dict]) -> int:
    """How many rows have both a type box and an amount box marked, as every transaction must."""
    f = rows[0]["layout"] if rows else GRID
    return sum(any(k in r["marks"] for k in f["kinds"]) and any(k >= f["amounts"] for k in r["marks"]) for r in rows)


def find_rows(pages: list) -> list[list[dict]]:
    """The transaction rows on each page of one filing ([] for a page that isn't a form we know).

    A grid page whose lines are too faint takes its columns from the filing's clearer pages, stretched
    between the ends of its own black band. Of the possible fits, the one with most complete rows wins."""
    import numpy as np
    found = [form_rows(p) for p in pages]
    if any(found):
        return found
    seen = [grid_cols(p) for p in pages]
    clear = [[(x - c[2]) / (c[-1] - c[2]) for x in c] for c in seen if c]
    shapes = [GRID_LINES] + ([np.median(clear, axis=0)] if clear else [])
    ends = [(c[2], c[-1]) for c in seen if c]
    out = []
    for page, own in zip(pages, seen):
        bands = black_bands(page)
        spans = [(x0, x1) for x0, x1, *_ in bands[:1]] or ([tuple(np.median(ends, axis=0))] if ends and own else [])
        tries = ([own] if own else []) + [[int(round(x0 + f * (x1 - x0))) for f in shape] for x0, x1 in spans for shape in shapes]
        tries = [grid_rows(page, c, bands) for c in tries if c[0] >= 0 and c[-1] < page.shape[1]]
        best = max(tries, key=_complete, default=[])
        out.append(best if _complete(best) else [])
    return out


def _unruled(cell, longest: int):
    """The cell without leftover bits of the ruled lines: horizontal strokes longer than any letter's."""
    import numpy as np
    n = longest
    if cell.shape[1] < n:
        return cell.copy()
    total = np.cumsum(np.pad(cell, ((0, 0), (1, 0))), 1, dtype=np.int32)
    starts = total[:, n:] - total[:, :-n] == n          # a stroke of n pixels starts here
    total = np.cumsum(np.pad(starts, ((0, 0), (n, n - 1))), 1, dtype=np.int32)
    return cell & ~(total[:, n:] - np.pad(total, ((0, 0), (1, 0)))[:, 1:-n] > 0)


def _inside(ink, x: int, top: int, bottom: int, step: int) -> int:
    """The first column clear of the ruled line near x, going right (step 1) or left (-1). The line is faint
    and broken, and the text all but touches it, so it is looked for over a stretch of the page."""
    import numpy as np
    x0 = max(0, x - 9)
    strip = ink[max(0, top - 130):bottom + 130, x0:x + 10].mean(0)
    line = np.where(strip >= max(0.25, 0.6 * strip.max()))[0]
    if not len(line) or line[-1] - line[0] > 7:
        return x + 4 * step
    return x0 + (int(line[-1]) + 2 if step > 0 else int(line[0]) - 1)


def _words(ink, top: int, bottom: int, left: int, right: int):
    """The text of one cell, without the table's own lines, the edges of the rows above and below, or specks
    (full stops among them: company names read better without)."""
    from .scan_dates import blobs
    x0, x1 = _inside(ink, left, top, bottom, 1), _inside(ink, right, top, bottom, -1)
    cell = _unruled(_unruled(ink[max(0, top):bottom, x0:x1], 45).T, 22).T
    for a, b, y0, y1, mask in blobs(cell):
        if y1 - y0 <= 7 or (y1 - y0 < 11 and (y0 == 0 or y1 == len(cell))):
            cell[y0:y1, a:b] &= ~mask
    return cell


def _ocr_cells(ink, rows: list[dict], spans: tuple, digits: str = "", scale: int = 2) -> list[list[str]]:
    """OCR the cells between the given column pairs of every row, in one tesseract call.

    The cells are cut out (leaving the grid lines behind), stacked on a clean canvas and enlarged, which
    reads far better than the whole page does. `digits` limits what can be read."""
    import numpy as np
    from PIL import Image
    M = rows[0].get("layout", GRID)["margin"] if rows else 7
    pieces = []
    for r in rows:
        a, b, c = r["top"], r["bottom"], r["cols"]
        if digits:      # dates sit hard against the right-hand line, so stop just short of it
            pieces.append([_unruled(ink[a + M:b - M + 3, c[i] + M:c[j] - 3], int(0.8 * (b - a))) for i, j in spans])
        else:
            pieces.append([_words(ink, a, b, c[i], c[j]) for i, j in spans])
    if not pieces:
        return []
    n = len(spans)
    rowh = max(p[k].shape[0] for p in pieces for k in range(n)) + 30
    widths = [max(p[k].shape[1] for p in pieces) + 60 for k in range(n)]
    canvas = np.zeros((rowh * len(pieces) + 30, sum(widths) + 30), bool)
    starts = [15 + sum(widths[:k]) for k in range(n)]
    for i, p in enumerate(pieces):
        for k in range(n):
            h, w = p[k].shape
            canvas[15 + i * rowh:15 + i * rowh + h, starts[k]:starts[k] + w] = p[k]
    img = Image.fromarray(((~canvas) * 255).astype("uint8"))
    img = img.resize((img.width * scale, img.height * scale), Image.LANCZOS)
    args = ["--psm", "6"] + (["-c", f"tessedit_char_whitelist={digits}"] if digits else [])
    with tempfile.TemporaryDirectory() as td:
        png = Path(td) / "cells.png"
        img.save(png)
        tsv = subprocess.run(["tesseract", str(png), "-", *args, "tsv"], capture_output=True, text=True,
                             timeout=300, env={**os.environ, "OMP_THREAD_LIMIT": "1"}).stdout
    out = [[[] for _ in range(n)] for _ in pieces]
    for w in csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        text = (w.get("text") or "").strip()
        if not text:
            continue
        cy = (int(w["top"]) + int(w["height"]) // 2) // scale
        cx = (int(w["left"]) + int(w["width"]) // 2) // scale
        i = min(len(pieces) - 1, max(0, (cy - 15) // rowh))
        k = max(j for j in range(n) if cx >= starts[j] - 30) if cx >= starts[0] - 30 else 0
        order = (int(w["block_num"]), int(w["par_num"]), int(w["line_num"]), int(w["word_num"]))
        out[i][k].append((order, text))
    return [[" ".join(t for _, t in sorted(cell)) for cell in row] for row in out]


def _ocr_date(s: str, filed: date) -> str | None:
    s = s.replace("O", "0").replace("o", "0").replace(" ", "")
    m = re.search(r"(\d{1,2})[/-](\d{1,2})[/-](20\d\d|\d\d)", s) or re.fullmatch(r"(\d{2})1?(\d{2})1?(\d{2})", s)
    if not m:
        return None
    mo, d, y = int(m[1]), int(m[2]), int(m[3][-2:]) + 2000
    if mo > 12 and m[1][0] in "234789":    # a leading 1 read as 2, 4, 3, 7 ...
        mo = 10 + mo % 10
    if d > 31 and m[2][0] in "689":        # a leading 0 read as 6, 8 or 9
        d = d % 10
    try:
        v = date(y, mo, d)
    except ValueError:
        return None
    return v.isoformat() if filed - timedelta(days=800) <= v <= filed else None


def _ocr_owner(s: str) -> str | None:
    """SP / DC / JT as OCR reads them ("pe", "oc" and "be" are DC; "sP", "<P" are SP); None if blank."""
    u = s.upper()
    if "J" in u or "T" in u:
        return "joint"
    if "S" in u:
        return "spouse"
    if any(ch in u for ch in "DCEOV"):
        return "child"
    if "P" in u:
        return "spouse"
    return None


def _owner(cell, text: str) -> str | None:
    """Whose trade it is, from the shapes of the two letters: D and P have a straight left side (and C, nearly),
    S, J and T don't. Text recognition garbles so short a word, so `text`, its reading, only settles doubts."""
    from .scan_dates import blobs
    two = sorted((b for b in blobs(cell) if b[3] - b[2] >= 11 and 5 <= b[1] - b[0] <= 20), key=lambda b: b[0])
    if len(two) != 2 or two[1][0] - two[0][1] > 8:
        return _ocr_owner(text)
    runs = lambda col: max((len(r) for r in "".join("x" if v else " " for v in col).split()), default=0)
    straight = tuple(max(runs(mask[:, k]) for k in range(4)) >= 0.8 * len(mask) for *_, mask in two)
    if straight == (True, True):        # DC, or an SP whose S is smudged
        return "spouse" if _ocr_owner(text) == "spouse" else "child"
    return {(True, False): "child", (False, True): "spouse", (False, False): "joint"}[straight]


def _landscape(img):
    return img.rotate(90, expand=True) if img.height > img.width * 1.1 else img


def scan_page(ink, rows: list[dict], filed: date) -> list[dict]:
    """The transactions in the rows found on one scanned page."""
    form = rows[0]["layout"]
    d1, d2 = form["dates"]
    chars = "0123456789/" if form is GRID else "0123456789/-"
    first = form["amounts"]
    trades: list[dict] = []
    last_owner = "self"
    texts = _ocr_cells(ink, rows, ((0, 1), (1, 2)))
    dates = _read_dates(ink, rows, (d1, d2), chars, filed)
    for r, (owner, asset), (when, notified) in zip(rows, texts, dates):
        cell = _words(ink, r["top"], r["bottom"], r["cols"][0], r["cols"][1])
        owner = _owner(cell, owner) or last_owner     # rows in a section share an owner
        last_owner = owner
        asset = re.sub(r"\s+", " ", asset.replace("|", " ")).strip(" _-—.;:'\"")
        mk = r["marks"]
        if len(asset) < 3 or not mk or not (when or notified):
            continue
        kinds = {k: mk[k] for k in form["kinds"] if k in mk}
        typ = form["kinds"][max(kinds, key=kinds.get)] if kinds else None
        if typ == "sell" and form["partial"] in mk:
            typ = "sell_part"
        bands = {k: mk[k] for k in range(first, first + 11) if k in mk}
        lo, hi = SCAN_BANDS[max(bands, key=bands.get) - first] if bands else (None, None)
        trades.append({"owner": owner, "asset": asset, "type": typ, "date": when, "notified": notified,
                       "lo": lo, "hi": hi, "note": "", "code": "", "ticker": None, "kind": None, "ocr": True})
    return trades


def _timely(when: str | None, notified: str | None, filed: date) -> bool:
    """Trades must be reported within 45 days, and can't come after the filer was told of them."""
    return bool(when) and not (notified and when > notified) and (filed - date.fromisoformat(when)).days <= 60


def _read_dates(ink, rows: list[dict], cols: tuple[int, int], chars: str, filed: date) -> list[tuple]:
    """(trade date, date notified) of each row, each None if it can't be read.

    scan_dates compares the ink with every possible date. On the House's form every date is also read
    twice as text, at two sizes, and must come out the same; a third reading, of the cell on its own,
    settles a disagreement and checks a date that breaks the reporting rules. That reading decides
    where the ink fits two dates equally well."""
    from . import scan_dates
    iso = lambda pair: tuple(d and d.isoformat() for d in pair)
    if rows and "date_y" in rows[0]:
        cells = [[ink[max(0, r["date_y"][0]):r["date_y"][1], r["cols"][k] + 3:r["cols"][k + 1] + 16] for k in cols] for r in rows]
        def again(row, which):
            got = _ocr_date(_ocr_one(ink, rows[row], cols[which], chars), filed)
            return got and date.fromisoformat(got)
        return [iso(pair) for pair in scan_dates.read_page(cells, filed, again)]
    spans = tuple((c, c + 1) for c in cols)
    reads = [[[_ocr_date(t, filed) for t in row] for row in _ocr_cells(ink, rows, spans, chars, scale)] for scale in (2, 3)]
    out = []
    for r, one, two in zip(rows, *reads):
        got = []
        for k in (1, 0):            # the date notified first: the trade date can't be later
            notified = got[0] if got else None
            seen = [d for d in (one[k], two[k]) if d and not (notified and d > notified)]
            if len(seen) < 2 or seen[0] != seen[1] or not _timely(seen[0], None, filed):
                third = _ocr_date(_ocr_one(ink, r, cols[k], chars), filed)
                if third and not (notified and third > notified):
                    seen.append(third)
            agreed = next((d for d in seen if seen.count(d) >= 2), None)
            timely = [d for d in seen if _timely(d, notified, filed)]
            got.append(agreed or (timely[0] if len(set(timely)) == 1 else None))
        out.append((got[1], got[0]))
    cells = [[_words(ink, r["top"], r["bottom"], r["cols"][k], r["cols"][k + 1]) for k in cols] for r in rows]
    shapes = scan_dates.read_page(cells, filed, lambda row, k: out[row][k] and date.fromisoformat(out[row][k]),
                                  scan_dates.form_distances)
    return [tuple(d or (t if scan_dates.form_distances(cell, filed) is None else None) for d, t, cell in zip(iso(pair), text, two))
            for pair, text, two in zip(shapes, out, cells)]


def _ocr_one(ink, row: dict, col: int, chars: str) -> str:
    """One cell at four times its size, as a single line of text."""
    import numpy as np
    from PIL import Image
    c, m = row["cols"], row["layout"]["margin"]
    y0, y1 = row.get("date_y", (row["top"] + m, row["bottom"] - m + 3))
    cell = _unruled(ink[max(0, y0):y1, c[col] + m:c[col + 1] - 3], int(0.8 * (row["bottom"] - row["top"])))
    cell = np.pad(cell, 20)
    img = Image.fromarray(((~cell) * 255).astype("uint8"))
    img = img.resize((img.width * 4, img.height * 4), Image.LANCZOS)
    with tempfile.TemporaryDirectory() as td:
        img.save(Path(td) / "cell.png")
        return subprocess.run(["tesseract", str(Path(td) / "cell.png"), "-", "--psm", "7",
                               "-c", f"tessedit_char_whitelist={chars}"], capture_output=True, text=True, timeout=60,
                              env={**os.environ, "OMP_THREAD_LIMIT": "1"}).stdout.strip()


def _looks_like_a_table(ink) -> bool:
    """Whether a page has a ruled table on it (so skipping it would lose trades), not just a cover sheet."""
    H, W = ink.shape
    return len(_runs(ink[:, int(W * .1):int(W * .9)].mean(1) > 0.5, 6)) >= 8


def read_scan(pdf: Path, filed: date) -> tuple[list[dict], int] | None:
    """(transactions, pages with a table that couldn't be read) from a scanned PTR, or None if no page
    is a form we know."""
    if not (shutil.which("pdfimages") and shutil.which("tesseract")):
        raise RuntimeError("needs pdfimages and tesseract")
    import numpy as np
    from PIL import Image
    with tempfile.TemporaryDirectory() as td:
        subprocess.run(["pdfimages", "-png", str(pdf), str(Path(td) / "p")], check=True, timeout=300)
        images = [Image.open(png).convert("L") for png in sorted(Path(td).glob("p-*.png"))]
        pages = [np.array(_landscape(img)) < 128 for img in images if img.width >= 1200]
    found = find_rows(pages)
    if not any(found):
        return None
    trades = [t for page, rows in zip(pages, found) if rows for t in scan_page(page, rows, filed)]
    # page 1 is the House's cover form, whose table just says "see attached"
    missed = sum(_looks_like_a_table(page) or bool(black_bands(page)) for page, rows in list(zip(pages, found))[1:] if not rows)
    return trades, missed


def believable(trades: list[dict]) -> bool:
    """Whether a scan was read well enough to publish. Exchanges are rare, and every row has a type, an
    amount and a date, so a filing that breaks those rules in bulk was misread."""
    n = len(trades)
    share = lambda bad: sum(map(bad, trades)) / n
    return not n or (share(lambda t: t["type"] == "exchange") <= 0.25 and share(lambda t: not t["type"]) <= 0.15
                     and share(lambda t: t["lo"] is None) <= 0.25 and share(lambda t: not t["date"]) <= 0.25)


# ---------- names to tickers (for scans, whose forms give names only) ----------

_DROP = {"CMN", "CMIN", "CIMN", "CHIN", "CMM", "CRN", "CNN", "CN", "COM", "COMMON", "STOCK", "INC", "INCORPORATED",
         "CORP", "CORPORATION", "CO", "COMPANY", "COS", "COMPANIES", "PLC", "LTD", "LIMITED", "LLC", "LP", "HOLDINGS",
         "HOLDING", "HLDGS", "GROUP", "THE", "CLASS", "CL", "A", "B", "C", "SHS", "ORD", "ADR", "ADS", "SPONSORED",
         "SPON", "NEW", "NV", "N", "V", "SA", "AG", "SE", "DE", "DEL", "DELAWARE", "ORDINARY", "SHARES", "REIT",
         "TR", "TRUST", "INTERNATIONAL", "INTL", "&", "AND", "ACMN", "CLASSA", "CLASSB", "CLASSC",
         "UNSPONSORED", "AKTIENGESELLSCHAFT"}
# Names the SEC list spells too differently to match, and short ones that scans often blur (TJX as TIX).
ALIASES = [(re.compile(p), t) for p, t in (
    (r"\bBUS(INESS)? MACH", "IBM"), (r"\bJ ?B ?HUNT\b|\bHUNT (J B|TRANS)", "JBHT"), (r"^(THE )?BANK ?OF ?N(EW )?Y(ORK)? MELLON", "BNY"),
    (r"^BERKSHIRE ?HATHAWAY", "BRK-B"), (r"^ALPHABET", "GOOGL"), (r"^D ?R ?HORTON", "DHI"), (r"^MARSH ?(ORD|CMN)\b", "MRSH"),
    (r"^T[JIL1]?X ?COMPANIES", "TJX"), (r"^[S5$]{1,3} ?&C TECH", "SSNC"), (r"^P ?G ?& ?E ?CORP", "PCG"),
    (r"^BLACKROCK FUNDING", "BLK"), (r"^F[5S] INC", "FFIV"))]
def name_tokens(name: str) -> tuple[str, ...]:
    name = re.sub(r"\bPUBLIC (LIMITED|LTD) (COMPANY|CO)\b", "PLC", name.upper().replace(".COM", " COM"))
    words = re.split(r"[^A-Z0-9&]+", name)
    out = []
    for w in words:
        if not w or w.isdigit() or w.startswith("USD"):
            continue
        for suf in ("INC", "CORP", "LTD", "PLC"):     # OCR glues "ALPHABETINC", "FLEXLTD"
            if len(w) > len(suf) + 3 and w.endswith(suf):
                w = w[: -len(suf)]
        if w not in _DROP:
            out.append(w)
    return tuple(out)


# Endings that say nothing about which company it is, for names whose words a scan ran together.
_ENDING = re.compile(r"(C[MIVHR]{1,3}N|CLASS[A-C8]?|CL[A-C]|COM|COMMON|STOCK|INCORPORATED|IN[CG]|CORPORATION|CORP|COMPANY|CO|LTD|"
                     r"LIMITED|PLC|SHS|SPON|SPONSORED|UNSPONSORED|ADR|ADS|HOLDINGS?|HLDGS|GROUP|GRP|NEW|THE|NV|ORD|LLC)$")


def letters(name: str) -> str:
    return re.sub(r"[^A-Z0-9&]+", "", name.upper()).replace("INTL", "INTERNATIONAL")


def stems(name: str) -> list[str]:
    """A name's letters with its endings taken off one at a time: "NIKECLASSBCMN", "NIKECLASSB", "NIKE"."""
    s = re.sub(r"^[TF]HE(?=[A-Z]{5})", "", letters(re.sub(r"\s*/\s*[A-Z]{2,3}/?\s*$", "", name.upper())))
    out = [s]
    while (m := _ENDING.search(s)) and m.start() >= 2:
        s = s[:m.start()]
        out.append(s)
    return out


class TickerMap:
    """Company name (as a disclosure form spells it) -> ticker."""

    def __init__(self, rows: list[tuple[str, str]]):
        """rows: (company title, ticker), preferred listings first."""
        self.exact: dict[tuple[str, ...], list] = {}        # words -> [(title, ticker)]
        self.bag: dict[frozenset, list] = {}
        self.stem: dict[str, list] = {}
        two: dict[tuple[str, ...], dict] = {}
        for title, t in rows:
            k = name_tokens(re.sub(r"\s*/\s*[A-Z]{2,3}/?\s*$", "", title.upper()))   # "CORNING INC /NY"
            if not k:
                continue
            self.exact.setdefault(k, []).append((title, t))
            self.bag.setdefault(frozenset(k), []).append((title, t))
            for s in stems(title):
                self.stem.setdefault(s, []).append((title, t))
            if len(k) >= 2:
                two.setdefault(k[:2], {}).setdefault(k, (title, t))
        self.two = {k: list(v.values()) for k, v in two.items() if len({t for _, t in v.values()}) == 1}
        self.names = {s: t for s, v in self.stem.items() if stems(s)[-1] == s for _, t in v[:1]}
        self.hits: dict[str, str] = {}      # names matched without guessing, for OCR typos to match against
        self.complete = True                # False when the SEC's list couldn't be fetched

    @classmethod
    def from_sec(cls, extra: list[tuple[str, str]] = ()) -> "TickerMap":
        try:
            j = json.loads(get(SEC_TICKERS))
            rows = [(v["title"], v["ticker"].replace(".", "-")) for v in j.values()]
        except Exception as e:
            print(f"  congress: SEC ticker list unavailable ({e})", file=sys.stderr)
            rows = []
        tm = cls(list(extra) + rows)
        tm.complete = bool(rows)
        return tm

    @staticmethod
    def tidy(name: str) -> str:
        """A name off a scanned form without what follows it ("CMN CLASS A VOTING") and with its endings
        spelled out: the form cuts long ones short ("INCORPO") and scans blur them ("CORPORATIGN")."""
        name = name.upper()
        head = re.split(r"\s(?:C[MIVHR]{1,3}N|REGOFF|NON VTG)\b", name)[0]
        words = []
        for w in (head if len(head) >= 3 else name).split():
            for full in ("INCORPORATED", "CORPORATION", "HOLDINGS", "COMPANY", "LIMITED"):
                if len(w) >= 5 and full.startswith(w) or len(w) >= 7 and difflib.SequenceMatcher(None, w, full).ratio() >= 0.85:
                    w = full
            words.append(w)
        return re.sub(r"\bPUBLIC LIM\w*( COMP\w*)?$", "PLC", " ".join(words))

    def lookup(self, name: str, fuzzy: bool = True) -> str | None:
        name = self.tidy(name)
        k = name_tokens(name)
        if not k:
            return None
        plain = " ".join(re.split(r"[^A-Z0-9&$]+", name.upper())).strip()
        t = next((v for a, v in ALIASES if a.search(plain)), None)
        found = None if t else self.exact.get(k) or self.bag.get(frozenset(k))
        if not t and not found and len(k) > 1 and len(k[0]) == 2:       # "AO SMITH": the SEC has "SMITH A O CORP"
            found = self.exact.get((*k[1:], *k[0])) or self.bag.get(frozenset((*k[0], *k[1:])))
        parts = stems(name)
        if not t and not found:
            found = next((self.stem[s] for s in parts if s in self.stem and len(s) >= 3 or s in ("3M", "F5", "GE", "HP")), None)
        if not t and not found:
            # extra words on the form ("NIKE CLASS B CMN"): try shorter prefixes
            for n in range(len(k) - 1, 0, -1):
                if n == 1 and any(len(w) > 3 for w in k[1:]):      # "Vertex" is not Vertex Pharmaceuticals
                    break
                found = self.exact.get(k[:n])
                if found:
                    break
        if not t and not found and len(k) >= 2:
            found = self.two.get(k[:2])
        if found:       # "Compass, Inc." or "Compass Group PLC": the one spelled most like the form
            full = letters(name)
            like = lambda title: difflib.SequenceMatcher(None, full, letters(title)).ratio()
            t = found[0][1] if len(found) == 1 else max(found, key=lambda f: round(like(f[0]), 3))[1]
        if t:
            self.hits[parts[-1]] = t
            return t
        if not fuzzy or len(parts[-1]) < 5:     # in a short name, one letter off is another company
            return None
        # OCR typos ("NETFUX", "UNITEOHEALTH"): close to a name already read cleanly, or very close to any
        return closest(parts[-1], self.hits, 0.75) or closest(parts[-1], self.names, 0.86 if len(parts[-1]) >= 12 else 0.92)


def closest(name: str, names: dict[str, str], cutoff: float) -> str | None:
    """The ticker of the name closest to this one, if it is close, begins alike and isn't tied with another company."""
    hits = [h for h in difflib.get_close_matches(name, list(names), n=5, cutoff=cutoff) if same_start(name, h)]
    if not hits:
        return None
    score = lambda h: difflib.SequenceMatcher(None, name, h).ratio()
    best = score(hits[0])
    return names[hits[0]] if len({names[h] for h in hits if score(h) > best - 0.01}) == 1 else None


def same_start(a: str, b: str) -> bool:
    """Whether two names begin alike. A misread keeps most of the start ("NETFUX" for Netflix) or adds junk
    before it, while a different company with the same ending ("AKAMAI TECHNOLOGIES" and "ZEBRA TECHNOLOGIES")
    begins differently."""
    ratio = lambda x, y: difflib.SequenceMatcher(None, x, y).ratio()
    return ratio(a[:5], b[:5]) >= 0.6 or max(ratio(a[k:k + 5], b[:5]) for k in range(1, 3)) >= 0.7


_NOTE = re.compile(r"\bL[I1L|]N[KX][E3F][DO0]|\bINDICES\b|\bBASKET\b|\bNOTES?\b|CERTIFICATE|\bCD\b|DEPOSIT|"
                   r"\bPERPET|\bPFD\b|\bPREFERRED\b")


def classify_scan(t: dict, tickers: TickerMap, fuzzy: bool = True) -> None:
    a = t["asset"].upper()
    m = re.search(r"\b(CALL|PUT)\s*[/|I1]\s*([A-Z]{1,5})\b", a)
    if m:
        t["ticker"], t["kind"] = m[2], "option"
        t["note"] = t["asset"]
        return
    if _NOTE.search(a):     # a bank's note that follows an index, or a preferred share: not the company's stock
        t["kind"] = "other"
        return
    if re.search(r"\bBONDS?\b|TREASURY|\d+(\.\d+)?\s*%|\bMUNI\b|MUNICIPAL|\bDUE\b|\bBDS?\b|\bREV\b|\d{1,2}/\d{1,2}/\d{2,4}", a):
        t["kind"] = "bond"
        return
    t["ticker"] = tickers.lookup(t["asset"], fuzzy)
    if re.search(r"\bETF\b|FUND\b|ISHARES|SPDR|VANGUARD|TAX ?EXEMPT", a):
        t["kind"] = "fund"
        t["ticker"] = t["ticker"] if tickers.exact.get(name_tokens(t["asset"])) else None
    else:
        # a town's or a state's bond says so in abbreviations ("KANE CNTY ILL CMNTY UNIT SCH DIST")
        town = re.search(r"\bCNTYS?\b|\bSCH\b|\bAUTH|\bGO\b|\bREVS?\b|\bHSG\b|\bST\b.* TAX\b|\bWTR\b", a)
        t["kind"] = "stock" if t["ticker"] else "bond" if town else "other"


def rematch(trades: list[dict], tickers: TickerMap) -> None:
    """Match scanned rows (in the saved form) to tickers again, all together. It is cheap next to OCR, so
    better matching reaches cached filings too, and each typo is tried against every clean name of the year."""
    rows = [{"asset": t["a"], "ticker": None, "kind": None, "note": ""} for t in trades]
    classify_all(rows, tickers)
    for t, r in zip(trades, rows):
        t["t"], t["k"] = r["ticker"], r["kind"]
        t.pop("n", None)
        if r["note"]:
            t["n"] = r["note"]


def classify_all(trades: list[dict], tickers: TickerMap) -> None:
    """Clean names first, so the OCR typos can be matched against them."""
    for t in trades:
        classify_scan(t, tickers, fuzzy=False)
    for t in trades:
        if t["kind"] == "other" and not t["ticker"]:
            classify_scan(t, tickers, fuzzy=True)


# ---------- Senate ----------

def senate_session():
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    home = get(SENATE + "/search/home/", opener).decode("utf-8", "replace")
    tok = re.search(r'name="csrfmiddlewaretoken" value="([^"]+)"', home).group(1)
    get(SENATE + "/search/home/", opener, {"prohibition_agreement": "1", "csrfmiddlewaretoken": tok},
        {"Referer": SENATE + "/search/home/"})
    csrf = next(c.value for c in jar if c.name == "csrftoken")
    return opener, csrf


def senate_filings(since: date) -> tuple[list[dict], object]:
    opener, csrf = senate_session()
    out, start = [], 0
    while True:
        j = json.loads(get(SENATE + "/search/report/data/", opener, {
            "start": str(start), "length": "100", "report_types": "[11]", "filer_types": "[]",
            "submitted_start_date": since.strftime("%m/%d/%Y") + " 00:00:00", "submitted_end_date": "",
            "candidate_state": "", "senator_state": "", "office_id": "", "first_name": "", "last_name": "",
            "csrfmiddlewaretoken": csrf}, {"Referer": SENATE + "/search/", "X-CSRFToken": csrf}))
        for first, last, who, link, filed in j["data"]:
            href = re.search(r'href="([^"]+)"', link)
            if not href or "(Senator)" not in who:
                continue
            path = href.group(1)
            out.append({"chamber": "senate", "doc": path.rstrip("/").split("/")[-1], "first": first.strip(),
                        "last": last.strip(), "display": who, "filed": iso(filed), "url": SENATE + path,
                        "paper": "/paper/" in path, "amendment": "Amendment" in link})
        start += 100
        if start >= int(j.get("recordsFiltered") or 0) or not j["data"]:
            break
    return out, opener


def _cell(s: str) -> str:
    s = re.sub(r"<div class=\"text-muted\">.*?</div>", " ", s, flags=re.S)
    return re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


def parse_senate_html(page: str) -> list[dict]:
    body = page.split("<tbody>", 1)[-1].split("</tbody>", 1)[0] if "<tbody>" in page else ""
    trades = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", body, re.S):
        cells = [_cell(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
        if len(cells) < 8:
            continue
        _, dt, owner, ticker, asset, atype, typ, amount = cells[:8]
        comment = cells[8] if len(cells) > 8 else ""
        lo, hi = amount_range(amount)
        at = atype.lower()
        kind = ("option" if "option" in at else "stock" if at.startswith("stock") else
                "bond" if re.search(r"bond|municipal|treasury|government|corporate", at) else
                "fund" if re.search(r"fund|etf", at) else "other")
        tick = ticker.strip() if re.fullmatch(r"[A-Z][A-Z0-9.\-]{0,9}", ticker.strip()) else None
        trades.append({"owner": OWNER.get(owner.strip().lower(), "self"), "asset": asset, "type": side(typ),
                       "date": iso(dt), "notified": None, "lo": lo, "hi": hi,
                       "note": "" if comment in ("--", "") else comment[:220], "code": "",
                       "ticker": tick.replace(".", "-") if tick else None, "kind": kind})
    return trades


# ---------- members ----------

def _norm(s: str) -> str:
    import unicodedata
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    s = re.sub(r",?\s*(jr|sr|ii|iii|iv)\.?$", "", s.strip(), flags=re.I)
    return re.sub(r"[^a-z]", "", s.lower())


class Members:
    """Who filed: bioguide id, name, chamber, party, state and district, from the congress-legislators lists."""

    def __init__(self, people: list[dict], former: list[dict] = ()):
        self.by_seat: dict[str, dict] = {}
        self.current: list[dict] = []
        self.former: list[dict] = []
        self.info: dict[str, dict] = {}
        for pool, src in ((self.current, people), (self.former, former)):
            for p in src:
                t = p["terms"][-1]
                pid = p["id"]["bioguide"]
                if pid in self.info:
                    continue
                name = p["name"].get("official_full") or f'{p["name"].get("nickname") or p["name"]["first"]} {p["name"]["last"]}'
                party = {"Democrat": "D", "Republican": "R", "Independent": "I"}.get(t.get("party"), (t.get("party") or "?")[:1])
                self.info[pid] = {"id": pid, "name": name, "chamber": "house" if t["type"] == "rep" else "senate",
                                  "party": party, "state": t["state"],
                                  "district": t.get("district") if t["type"] == "rep" else None}
                if pool is self.former:
                    self.info[pid]["former"] = True
                rec = {"id": pid, "first": _norm(p["name"]["first"]), "nick": _norm(p["name"].get("nickname", "")),
                       "last": _norm(p["name"]["last"]), "senate": t["type"] == "sen"}
                pool.append(rec)
                if pool is self.current and t["type"] == "rep":
                    self.by_seat[f'{t["state"]}{int(t.get("district") or 0):02d}'] = rec

    @staticmethod
    def _by_name(pool: list[dict], first: str, last: str, senate: bool | None) -> str | None:
        last = _norm(last)
        hits = [r for r in pool if r["last"] == last or (len(last) > 5 and (r["last"].endswith(last) or last.endswith(r["last"])))]
        if len(hits) > 1:
            f = _norm(first)[:3]
            hits = [r for r in hits if r["first"].startswith(f) or (r["nick"] and r["nick"].startswith(f))] or hits
        if len(hits) > 1 and senate is not None:
            hits = [r for r in hits if r["senate"] == senate] or hits
        return hits[0]["id"] if len(hits) == 1 else None

    def _find(self, first: str, last: str, senate: bool) -> str | None:
        # the same chamber first, then anyone current (members change chambers), then former members
        return (self._by_name([r for r in self.current if r["senate"] == senate], first, last, None)
                or self._by_name(self.current, first, last, senate)
                or self._by_name(self.former, first, last, senate))

    def house(self, f: dict) -> str:
        seat = f.get("state_dst", "").upper()
        rec = self.by_seat.get(seat)
        if rec and (rec["last"] in _norm(f["last"]) or _norm(f["last"]) in rec["last"]):
            return rec["id"]
        found = self._find(f["first"], f["last"], senate=False)
        if found:
            return found
        key = f'H-{seat}-{_norm(f["last"])}'
        self.info.setdefault(key, {"id": key, "name": f'{f["first"]} {f["last"]}'.strip(), "chamber": "house",
                                   "party": "?", "state": seat[:2], "district": int(seat[2:]) if seat[2:].isdigit() else None,
                                   "former": True})
        return key

    def senate(self, f: dict) -> str:
        found = self._find(f["first"], f["last"], senate=True)
        if found:
            return found
        key = f"S-{_norm(f['last'])}"
        self.info.setdefault(key, {"id": key, "name": f'{f["first"]} {f["last"]}'.strip(), "chamber": "senate",
                                   "party": "?", "state": "", "district": None})
        return key


# ---------- cache ----------

def load_cache(paths_or_urls: list) -> dict[str, dict]:
    """Filings already read: {doc: {filing..., trades: [...]}} from earlier congress.json files."""
    cache: dict[str, dict] = {}
    for src in paths_or_urls:
        try:
            if isinstance(src, Path):
                if not src.exists():
                    continue
                doc = json.loads(src.read_text())
            else:
                doc = json.loads(get(src, timeout=20))
        except Exception as e:
            print(f"  congress cache {src}: {e}", file=sys.stderr)
            continue
        if doc.get("parser") != PARSER:
            continue
        by_doc: dict[str, list] = {}
        for t in doc.get("trades", []):
            by_doc.setdefault(t["d"], []).append(t)
        who = {m["id"]: m for m in doc.get("members", [])}
        for f in doc.get("filings", []):
            if f["doc"] not in cache or (f.get("read_at") or "") > (cache[f["doc"]].get("read_at") or ""):
                cache[f["doc"]] = {**f, "trades": by_doc.get(f["doc"], []), "member": who.get(f["m"])}
    return cache


# ---------- building ----------

def compact(t: dict, member: str, doc: str, filed: str) -> dict:
    out = {"m": member, "d": doc, "o": t["owner"], "t": t["ticker"], "a": t["asset"][:120], "k": t["kind"],
           "x": t["type"], "dt": t["date"], "fd": filed, "lo": t["lo"], "hi": t["hi"]}
    if t["date"] and t["date"] > filed:     # a slip on the form: no one reports a trade before making it
        out["dt"], out["wd"] = None, t["date"]
    if not out["dt"] and t.get("notified") and t["notified"] <= filed:
        out["nd"] = t["notified"]
    if t.get("note"):
        out["n"] = t["note"]
    if t.get("ocr"):
        out["ocr"] = 1
    return out


def house_index(year: int) -> list[dict]:
    z = zipfile.ZipFile(io.BytesIO(get(HOUSE_INDEX.format(year=year), timeout=60)))
    root = ET.fromstring(z.read(f"{year}FD.xml"))
    out = []
    for m in root.iter("Member"):
        g = lambda k: (m.findtext(k) or "").strip()
        if g("FilingType") != "P" or not g("DocID"):
            continue
        out.append({"chamber": "house", "doc": g("DocID"), "first": g("First"), "last": g("Last"),
                    "state_dst": g("StateDst"), "filed": iso(g("FilingDate")),
                    "url": HOUSE_PTR.format(year=year, doc=g("DocID"))})
    return out


PDF_DIR = os.environ.get("CONGRESS_PDF_DIR")   # keep downloaded PDFs here (for working on the parsers)


def fetch_pdf(f: dict) -> bytes:
    if PDF_DIR:
        p = Path(PDF_DIR) / f"{f['doc']}.pdf"
        if p.exists():
            return p.read_bytes()
    b = get(f["url"], timeout=60)
    if not b.startswith(b"%PDF"):
        raise RuntimeError("not a PDF")
    if PDF_DIR:
        Path(PDF_DIR).mkdir(parents=True, exist_ok=True)
        (Path(PDF_DIR) / f"{f['doc']}.pdf").write_bytes(b)
    return b


def read_house_text(f: dict) -> tuple[str, list[dict]] | None:
    """A typed (electronic) House filing, or None if it's a scan."""
    if not shutil.which("pdftotext"):
        raise RuntimeError("needs pdftotext")
    pdf = fetch_pdf(f)
    text = subprocess.run(["pdftotext", "-layout", "-", "-"], input=pdf, capture_output=True, timeout=120).stdout
    text = text.decode("utf-8", "replace")
    if re.search(r"\d{2}/\d{2}/\d{4}", text):
        return "read", parse_house_text(text)
    return None


def read_house_scan(f: dict) -> tuple[str, list[dict], dict]:
    """(status, trades, what couldn't be read) of a scanned House filing."""
    with tempfile.TemporaryDirectory() as td:
        pdf = Path(td) / "f.pdf"
        pdf.write_bytes(fetch_pdf(f))
        got = read_scan(pdf, date.fromisoformat(f["filed"]))
    if got is None:
        return "paper", [], {}
    trades, pages = got
    if not believable(trades):
        print(f"  congress: scan {f['doc']} ({f['first']} {f['last']}) read too poorly to publish", file=sys.stderr)
        return "paper", [], {}
    # a row with no buy or sell box marked can't be used
    return "read", [t for t in trades if t["type"]], {"pages": pages, "rows": sum(not t["type"] for t in trades)}


class SenateSession:
    """The Senate site wants its terms accepted in a session; sessions time out, so renew on a refusal."""

    def __init__(self, opener=None):
        self.opener = opener

    def page(self, url: str) -> str:
        for attempt in range(2):
            if self.opener is None:
                self.opener = senate_session()[0]
            try:
                page = get(url, self.opener, headers={"Referer": SENATE + "/search/"}).decode("utf-8", "replace")
                if "<tbody>" in page:
                    return page
            except urllib.error.HTTPError as e:
                if e.code != 403:
                    raise
            self.opener = None          # refused or bounced to the terms page: start a new session
            time.sleep(3)
        raise RuntimeError("the Senate site refused the request twice")


def read_senate(f: dict, session: SenateSession) -> tuple[str, list[dict]]:
    if f.get("paper"):
        return "paper", []
    return "read", parse_senate_html(session.page(f["url"]))


def drop_repeats(filings: list[dict]) -> int:
    """Count each trade once. Members correct a report by filing it again, so when two of someone's filings
    list mostly the same trades only the later one is kept (the other gets "by": the filing that replaced it).
    A trade that turns up in two otherwise different filings stays in the first. Returns how many were dropped."""
    from collections import Counter
    key = lambda t: (t["dt"] or t.get("wd"), t["o"], t["t"] or t["a"].lower(), t["x"], t["lo"])
    mine: dict[str, list[dict]] = {}
    for f in filings:
        if f["trades"] and not any(t.get("ocr") for t in f["trades"]):
            mine.setdefault(f["m"], []).append(f)
    dropped = 0
    for fs in mine.values():
        fs.sort(key=lambda f: (f["filed"], bool(f.get("amendment")), f["doc"]))
        counts = [Counter(map(key, f["trades"])) for f in fs]
        for i, old in enumerate(fs):
            for j in range(i + 1, len(fs)):
                same = (counts[i] & counts[j]).total()
                if same >= 0.6 * max(counts[i].total(), counts[j].total()):
                    old["by"] = fs[j]["doc"]
                    dropped += len(old["trades"])
                    old["trades"], counts[i] = [], Counter()
                    break
        seen: Counter = Counter()
        for f, c in zip(fs, counts):
            again, keep = c & seen, []
            for t in f["trades"]:
                if again[key(t)] > 0:
                    again[key(t)] -= 1
                    dropped += 1
                else:
                    keep.append(t)
            f["trades"] = keep
            seen |= c
    return dropped


RETURN_TICKERS = 1500    # stocks to price for "stock since the trade" (the featured members' always included)


def add_returns(trades: list[dict]) -> int:
    """Set r (the stock's move from the trade date to the latest close) and rs (the S&P 500's over the
    same days) on stock and option trades. A stock whose prices can't be fetched keeps the figures of the
    last build. Returns how many trades were priced now."""
    from bisect import bisect_right
    from collections import Counter

    from . import quotes

    use = [t for t in trades if t.get("t") and t.get("dt") and t["k"] in ("stock", "option")
           and re.fullmatch(r"[A-Z]{1,5}(-[A-Z])?", t["t"])]
    if not use:
        return 0
    counts = Counter(t["t"] for t in use)
    pick = {t["t"] for t in use if t["m"] in FEATURED} | {k for k, _ in counts.most_common(RETURN_TICKERS)}
    closes = quotes.daily_closes(sorted(pick | {"SPY"}))
    spy = closes.get("SPY")
    if not spy:
        print("  congress: no prices; keeping the last ones", file=sys.stderr)
        return 0

    def move(series, when: str) -> float | None:
        days, prices = series
        i = bisect_right(days, when)
        return prices[-1] / prices[i - 1] - 1 if i else None

    n = 0
    for t in use:
        s = closes.get(t["t"])
        if not s:
            continue
        r, rs = move(s, t["dt"]), move(spy, t["dt"])
        if r is None or rs is None:
            t.pop("r", None), t.pop("rs", None)
            continue
        t["r"], t["rs"] = round(r, 4), round(rs, 4)
        n += 1
    return n


def attempt(f: dict, fn, *args):
    try:
        return fn(f, *args)
    except Exception as e:
        print(f"  congress: {f['chamber']} {f['doc']} ({f['first']} {f['last']}): {e}", file=sys.stderr)
        return "error"


def build(today: date | None = None, reparse: bool = False, workers: int = 4, extra_names: list[tuple[str, str]] = (),
          out: Path = OUT, live_url: str | None = SITE_URL + "/data/congress.json", prices: bool = True) -> dict | None:
    today = today or datetime.now(timezone.utc).date()
    since = today - timedelta(days=WINDOW_DAYS)
    cache = {} if reparse else load_cache([out] + ([live_url] if live_url else []))
    print(f"  congress: {len(cache)} filings cached", file=sys.stderr)

    people = json.loads(get(LEGISLATORS, timeout=60))
    members = Members(people)

    filings: list[dict] = []
    ok_house = ok_senate = False
    for year in sorted({since.year, today.year}):
        try:
            filings += [f for f in house_index(year) if f["filed"] and f["filed"] >= since.isoformat()]
            ok_house = True
        except Exception as e:
            print(f"  congress: House index {year} unavailable ({e})", file=sys.stderr)
    try:
        senate, _ = senate_filings(since)
        filings += senate
        ok_senate = True
    except Exception as e:
        print(f"  congress: Senate search unavailable ({e})", file=sys.stderr)
    # if a source is down, keep what the cache had for it so the page doesn't lose a chamber
    have = {f["doc"] for f in filings}
    for doc, c in cache.items():
        if doc not in have and c["filed"] >= since.isoformat() and (
                (c["chamber"] == "house" and not ok_house) or (c["chamber"] == "senate" and not ok_senate)):
            filings.append({k: v for k, v in c.items() if k not in ("trades", "member")} | {"_cached_only": True})

    def match(f):
        return members.house(f) if f["chamber"] == "house" else members.senate(f)

    ids = [match(f) for f in filings if "first" in f]
    if any(i[:2] in ("H-", "S-") for i in ids):
        # someone who has left Congress (or changed seats): look in the list of former members too
        try:
            past = [p for p in json.loads(get(LEGISLATORS_PAST, timeout=120))
                    if p["terms"][-1].get("end", "") >= since.isoformat()]
            members = Members(people, past)
        except Exception as e:
            print(f"  congress: former members list unavailable ({e})", file=sys.stderr)

    tickers = None
    todo = []
    for f in filings:
        f["m"] = match(f) if "first" in f else f["m"]
        c = cache.get(f["doc"])
        if f["m"] not in members.info and c and c.get("member"):
            members.info[f["m"]] = {k: v for k, v in c["member"].items() if k != "note"}
        if f["m"] in HELD:
            f.update(status="paper", read_at=None, trades=[])
        elif c and c.get("status") in ("read", "paper") and c.get("v") == PARSER:
            f.update(status=c["status"], read_at=c.get("read_at"), trades=c["trades"],
                     **{k: c[k] for k in ("gaps", "by") if c.get(k)})
        else:
            todo.append(f)
    print(f"  congress: {len(filings)} filings in the last year, {len(todo)} to read", file=sys.stderr)

    scanned = any(t.get("ocr") for f in filings for t in f.get("trades", []))
    if scanned or any(f["chamber"] == "house" for f in todo):
        if not extra_names:      # the site's own stocks first, so their names win
            try:
                summ = json.loads((out.parent / "summary.json").read_text())
                extra_names = [(r["name"], r["ticker"]) for r in summ.get("stocks", []) if r.get("name")]
            except (OSError, ValueError):
                extra_names = []
        tickers = TickerMap.from_sec(extra_names)

    results = []
    # 1. typed House filings, read in parallel (downloads are the slow part)
    house_todo = [f for f in todo if f["chamber"] == "house"]
    with ThreadPoolExecutor(max_workers=workers) as ex:
        first = list(ex.map(lambda f: (f, attempt(f, read_house_text)), house_todo))
    scans = [f for f, r in first if r is None]
    results += [(f, r) for f, r in first if r is not None]
    # 2. scans are all computing, so one process per core
    if scans:
        print(f"  congress: reading {len(scans)} scanned filings with OCR", file=sys.stderr)
        with ProcessPoolExecutor(max_workers=max(1, min(os.cpu_count() or 2, 8))) as ex:
            for f, r in zip(scans, ex.map(attempt, scans, [read_house_scan] * len(scans))):
                if r != "error":
                    classify_all(r[1], tickers)
                    f["gaps"] = {k: v for k, v in r[2].items() if v}
                    r = r[:2]
                results.append((f, r))
    # 3. Senate pages share one session (a fresh one: the search's may have timed out by now); keep them gentle
    session = SenateSession()
    for f in [f for f in todo if f["chamber"] == "senate"]:
        results.append((f, attempt(f, read_senate, session)))
        time.sleep(0.3)
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    for f, r in results:
        if r == "error":
            f["status"] = "error"
            continue
        status, trades = r
        f.update(status=status, read_at=now,
                 trades=[compact(t, f["m"], f["doc"], f["filed"]) for t in trades])

    kept = [f for f in filings if f.get("status") in ("read", "paper")]
    if not kept:
        print("  congress: nothing read; leaving congress.json as it was", file=sys.stderr)
        return None
    drop_repeats(kept)
    trades = [t for f in kept for t in f["trades"]]
    if tickers and tickers.complete:
        rematch([t for t in trades if t.get("ocr")], tickers)
    trades.sort(key=lambda t: (t["fd"], t["dt"] or t.get("nd") or ""), reverse=True)
    if prices:
        print(f"  congress: {add_returns(trades)} trades priced", file=sys.stderr)
    used = {f["m"] for f in kept}
    doc = {
        "updated": now,
        "since": since.isoformat(),
        "parser": PARSER,
        "featured": [m for m in FEATURED if m in members.info],
        "members": sorted(({**members.info[m], **({"note": FEATURED[m]} if m in FEATURED else {})}
                           for m in used | set(FEATURED) if m in members.info), key=lambda m: m["name"]),
        "filings": sorted(({"doc": f["doc"], "m": f["m"], "chamber": f["chamber"], "filed": f["filed"],
                            "url": f["url"], "status": f["status"], "n": len(f["trades"]), "v": 0 if f["m"] in HELD else PARSER,
                            "read_at": f.get("read_at"), **{k: f[k] for k in ("gaps", "by") if f.get(k)}} for f in kept), key=lambda f: f["filed"], reverse=True),
        "trades": trades,
        "errors": sum(1 for f in filings if f.get("status") == "error"),
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, separators=(",", ":")))
    print(f"  congress: {len(trades)} trades from {len(kept)} filings by {len(used)} members "
          f"({doc['errors']} filings failed and will be retried)", file=sys.stderr)
    return doc


def split(out: Path) -> int:
    """congress/<TICKER>.json for each stock with a page: its trades and who made them, so that page
    needn't download every trade. Reads the summary.json and congress.json in `out`."""
    try:
        wanted = {s["ticker"] for s in json.loads((out / "summary.json").read_text())["stocks"]}
        doc = json.loads((out / "congress.json").read_text())
    except (OSError, ValueError, KeyError):
        return 0
    by_ticker: dict[str, list[dict]] = {}
    for t in doc["trades"]:
        if t.get("t") in wanted:
            by_ticker.setdefault(t["t"], []).append(t)
    folder = out / "congress"
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob("*.json"):
        if old.stem not in by_ticker:
            old.unlink()
    for ticker, trades in by_ticker.items():
        who = {t["m"] for t in trades}
        (folder / f"{ticker}.json").write_text(json.dumps(
            {"updated": doc["updated"], "members": [m for m in doc["members"] if m["id"] in who], "trades": trades},
            separators=(",", ":")))
    return len(by_ticker)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--reparse", action="store_true", help="read every filing again")
    ap.add_argument("--no-live", action="store_true", help="don't use the live site's congress.json as a cache")
    ap.add_argument("--no-prices", action="store_true", help="skip the 'stock since the trade' prices")
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args(argv)
    build(reparse=a.reparse, workers=a.workers, live_url=None if a.no_live else SITE_URL + "/data/congress.json",
          prices=not a.no_prices)
    return 0


if __name__ == "__main__":
    sys.exit(main())
