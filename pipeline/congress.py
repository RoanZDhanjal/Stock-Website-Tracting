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
from concurrent.futures import ThreadPoolExecutor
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
HELD = {"M001157"}       # Michael McCaul: a grid with fewer columns than the one read_scan knows
PARSER = 3               # bump to read every cached filing again after a parser change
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


def _mark(cell) -> int:
    """Ink of an "x" in a checkbox cell, or 0.

    Bits of the grid lines are left out first (rows or columns mostly inked). What's left counts
    only if it looks like a hand-sized x: thin strokes (at most 12 pixels of ink a row) over at least
    8 rows and 8 columns. Dashes left over from a skewed line are wide and flat, so they don't count."""
    import numpy as np
    if cell.size == 0:
        return 0
    cell = cell[np.ix_(cell.mean(1) < 0.5, cell.mean(0) < 0.5)]
    per_row = cell.sum(1)
    thin = (per_row >= 1) & (per_row <= 12)
    if thin.sum() < 8:
        return 0
    strokes = cell[thin]
    if (strokes.sum(0) > 0).sum() < 8:
        return 0
    return int(strokes.sum())


def grid_rows(ink) -> list[dict]:
    """Rows of the 20-column transaction grid on one page image (True = ink).

    Returns [{top, bottom, cols: [21 x positions], marks: {col: ink count}}] for each data row, or
    [] when the page isn't this layout. Column order: owner, asset, purchase, sale, exchange,
    capital gains, partial, date, date notified, ten amount bands, spouse/child over $1M."""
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
    rows = []
    for a, b in bands:
        c = cols
        if ink[a + 4:b - 3, c[2]:c[-1]].mean() > 0.5:
            continue                  # filled band
        marks, inked = {}, 0
        for k in list(range(2, 7)) + list(range(9, 19)):
            cell = ink[a + 3:b - 2, c[k] + 6:c[k + 1] - 5]
            n = _mark(cell)
            if n > 35:
                marks[k] = n
            if k >= 9 and cell.size and int(cell[np.ix_(cell.mean(1) < 0.5, cell.mean(0) < 0.5)].sum()) > 35:
                inked += 1
        rows.append({"top": a, "bottom": b, "cols": c, "marks": marks, "inked": inked})
    # The column headings ("$1,001 - $15,000" ...) read as marks in every amount column: that row
    # and the heading rows above it aren't transactions.
    heads = [i for i, r in enumerate(rows) if r["inked"] >= 3]
    return rows[heads[-1] + 1:] if heads else rows


def _ocr_cells(ink, rows: list[dict], spans: tuple, digits: bool = False) -> list[list[str]]:
    """OCR the cells between the given column pairs of every row, in one tesseract call.

    The cells are cut out (leaving the grid lines behind), stacked on a clean canvas and doubled
    in size, which reads far better than the whole page does."""
    import numpy as np
    from PIL import Image
    M = 7
    pieces = []
    for r in rows:
        a, b, c = r["top"], r["bottom"], r["cols"]
        # dates sit hard against the right-hand line, so stop just short of it
        pieces.append([ink[a + M:b - M + 3, c[i] + M:c[j] - (3 if digits else M - 2)] for i, j in spans])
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
    img = img.resize((img.width * 2, img.height * 2), Image.LANCZOS)
    args = ["--psm", "6"] + (["-c", "tessedit_char_whitelist=0123456789/"] if digits else [])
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
        cy = (int(w["top"]) + int(w["height"]) // 2) // 2
        cx = (int(w["left"]) + int(w["width"]) // 2) // 2
        i = min(len(pieces) - 1, max(0, (cy - 15) // rowh))
        k = max(j for j in range(n) if cx >= starts[j] - 30) if cx >= starts[0] - 30 else 0
        order = (int(w["block_num"]), int(w["par_num"]), int(w["line_num"]), int(w["word_num"]))
        out[i][k].append((order, text))
    return [[" ".join(t for _, t in sorted(cell)) for cell in row] for row in out]


def _ocr_date(s: str, filed: date) -> str | None:
    s = s.replace("O", "0").replace("o", "0").replace(" ", "")
    m = re.search(r"(\d{1,2})/(\d{1,2})/(20\d\d|\d\d)", s) or re.fullmatch(r"(\d{2})1?(\d{2})1?(\d{2})", s)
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


def read_scan(pdf: Path, filed: date) -> list[dict] | None:
    """Transactions from a scanned PTR in the grid layout, or None if no page has that layout."""
    if not (shutil.which("pdfimages") and shutil.which("tesseract")):
        raise RuntimeError("needs pdfimages and tesseract")
    import numpy as np
    from PIL import Image
    trades: list[dict] = []
    seen_grid = False
    with tempfile.TemporaryDirectory() as td:
        subprocess.run(["pdfimages", "-png", str(pdf), str(Path(td) / "p")], check=True, timeout=300)
        for png in sorted(Path(td).glob("p-*.png")):
            img = Image.open(png).convert("L")
            if img.width < 1200:
                continue
            if img.height > img.width * 1.1:
                img = img.rotate(90, expand=True)   # portrait scan of a landscape form
            ink = np.array(img) < 128
            rows = grid_rows(ink)
            if not rows:
                continue
            seen_grid = True
            last_owner = "self"
            texts = _ocr_cells(ink, rows, ((0, 1), (1, 2)))
            dates = _ocr_cells(ink, rows, ((7, 8), (8, 9)), digits=True)
            for r, (owner, asset), (d1, d2) in zip(rows, texts, dates):
                owner = _ocr_owner(owner) or last_owner     # rows in a section share an owner
                last_owner = owner
                asset = re.sub(r"\s+", " ", asset.replace("|", " ")).strip(" _-—.;:'\"")
                if len(asset) < 3 or not r["marks"]:
                    continue
                when, notified = _ocr_date(d1, filed), _ocr_date(d2, filed)
                if not (when or notified) and sum(ch.islower() for ch in asset) > sum(ch.isupper() for ch in asset):
                    continue    # a column heading ("Provide full name, not ticker symbol"): forms print names in capitals
                mk = r["marks"]
                kinds = {k: mk[k] for k in (2, 3, 4) if k in mk}
                typ = {2: "buy", 3: "sell", 4: "exchange"}[max(kinds, key=kinds.get)] if kinds else None
                if typ == "sell" and 6 in mk:
                    typ = "sell_part"
                bands = {k: mk[k] for k in range(9, 19) if k in mk}
                lo, hi = BANDS[max(bands, key=bands.get) - 9] if bands else (None, None)
                trades.append({"owner": owner, "asset": asset, "type": typ,
                               "date": when or notified, "notified": notified, "lo": lo, "hi": hi, "note": "", "code": "",
                               "ticker": None, "kind": None, "ocr": True})
    return trades if seen_grid else None


# ---------- names to tickers (for scans, whose forms give names only) ----------

_DROP = {"CMN", "CMIN", "CIMN", "CHIN", "CMM", "CRN", "CNN", "CN", "COM", "COMMON", "STOCK", "INC", "INCORPORATED",
         "CORP", "CORPORATION", "CO", "COMPANY", "COS", "COMPANIES", "PLC", "LTD", "LIMITED", "LLC", "LP", "HOLDINGS",
         "HOLDING", "HLDGS", "GROUP", "THE", "CLASS", "CL", "A", "B", "C", "SHS", "ORD", "ADR", "ADS", "SPONSORED",
         "SPON", "NEW", "NV", "N", "V", "SA", "AG", "SE", "DE", "DEL", "DELAWARE", "ORDINARY", "SHARES", "REIT",
         "TR", "TRUST", "INTERNATIONAL", "INTL", "&", "AND", "ACMN", "CLASSA", "CLASSB", "CLASSC",
         "UNSPONSORED", "AKTIENGESELLSCHAFT"}
# Names the SEC list spells too differently to match.
ALIASES = {"BUS MACH": "IBM", "B HUNT": "JBHT", "HUNT TRANS": "JBHT", "J B HUNT": "JBHT", "HUNT J B": "JBHT", "BANK OF NY MELLON": "BK",
           "BERKSHIRE HATHAWAY": "BRK-B", "ALPHABET": "GOOGL"}


def name_tokens(name: str) -> tuple[str, ...]:
    words = re.split(r"[^A-Z0-9&]+", name.upper().replace(".COM", " COM").replace("PUBLIC LIMITED COMPANY", "PLC"))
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


class TickerMap:
    """Company name (as a disclosure form spells it) -> ticker."""

    def __init__(self, rows: list[tuple[str, str]]):
        """rows: (company title, ticker), preferred listings first."""
        self.exact: dict[tuple[str, ...], str] = {}
        self.bag: dict[frozenset, str] = {}
        two: dict[tuple[str, ...], set] = {}
        for title, t in rows:
            k = name_tokens(re.sub(r"\s*/[A-Z]{2,3}/?\s*$", "", title.upper()))   # "CORNING INC /NY"
            if not k:
                continue
            self.exact.setdefault(k, t)
            self.bag.setdefault(frozenset(k), t)
            if len(k) >= 2:
                two.setdefault(k[:2], set()).add(self.exact[k])
        self.two = {k: next(iter(v)) for k, v in two.items() if len(v) == 1}
        self.joined = {" ".join(k): t for k, t in self.exact.items()}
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

    def lookup(self, name: str, fuzzy: bool = True) -> str | None:
        k = name_tokens(name)
        if not k:
            return None
        joined = " ".join(k)
        t = next((v for a, v in ALIASES.items() if joined.startswith(a) or f" {a}" in f" {joined}"), None)
        t = t or self.exact.get(k) or self.bag.get(frozenset(k))
        if not t:
            # extra words on the form ("NIKE CLASS B CMN"): try shorter prefixes
            for n in range(len(k) - 1, 0, -1):
                if n == 1 and len(k[0]) < 5 and any(len(w) > 3 for w in k[1:]):
                    break
                t = self.exact.get(k[:n])
                if t:
                    break
        if not t and len(k) >= 2:
            t = self.two.get(k[:2])
        if t:
            self.hits[joined] = t
            return t
        if not fuzzy:
            return None
        # OCR typos ("NETFUX", "UNITEOHEALTH"): close to a name already read cleanly, or very close to any
        return closest(joined, self.hits, 0.75) or closest(joined, self.joined, 0.86 if len(joined) >= 12 else 0.92)


def closest(name: str, names: dict[str, str], cutoff: float) -> str | None:
    """The ticker of the name closest to this one, if it is close, begins alike and isn't tied with another company."""
    hits = [h for h in difflib.get_close_matches(name, list(names), n=5, cutoff=cutoff) if same_start(name, h)]
    if not hits:
        return None
    score = lambda h: difflib.SequenceMatcher(None, name, h).ratio()
    best = score(hits[0])
    return names[hits[0]] if len({names[h] for h in hits if score(h) > best - 0.01}) == 1 else None


def same_start(a: str, b: str) -> bool:
    """Whether two names begin alike. A misread keeps the start ("NETFUX" for Netflix), or adds junk to the
    front ("INTLFLAVORS" for International Flavors, "FHE PRUCIER" for The Procter), while a different company with the same ending
    ("MAI CAPITAL MANAGEMENT" and "BIMINI CAPITAL MANAGEMENT") begins differently."""
    first = a.split(" ")[0]
    a, b = a.replace(" ", ""), b.replace(" ", "")[:8]
    ratio = lambda x: difflib.SequenceMatcher(None, x, b).ratio()
    return ratio(a[:8]) >= 0.5 or any(ratio(a[k:k + 8]) >= 0.75 for k in range(1, len(first) + 1))


def classify_scan(t: dict, tickers: TickerMap, fuzzy: bool = True) -> None:
    a = t["asset"].upper()
    m = re.search(r"\b(CALL|PUT)\s*[/|I1]\s*([A-Z]{1,5})\b", a)
    if m:
        t["ticker"], t["kind"] = m[2], "option"
        t["note"] = t["asset"]
        return
    if re.search(r"LINKED TO|\bNOTES?\b|CERTIFICATE|\bCD\b|DEPOSIT", a):
        t["kind"] = "other"
        return
    if re.search(r"\bBONDS?\b|TREASURY|\d+(\.\d+)?\s*%|\bMUNI\b|MUNICIPAL|\bDUE\b|\bBDS?\b|\bREV\b|\d{1,2}/\d{1,2}/\d{2,4}", a):
        t["kind"] = "bond"
        return
    t["ticker"] = tickers.lookup(t["asset"], fuzzy)
    if re.search(r"\bETF\b|\bFUND\b|ISHARES|SPDR|VANGUARD", a):
        t["kind"] = "fund"
        t["ticker"] = None if not tickers.exact.get(name_tokens(t["asset"])) else t["ticker"]
    else:
        t["kind"] = "stock" if t["ticker"] else "other"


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
            if f["doc"] not in cache or f.get("read_at", "") > cache[f["doc"]].get("read_at", ""):
                cache[f["doc"]] = {**f, "trades": by_doc.get(f["doc"], []), "member": who.get(f["m"])}
    return cache


# ---------- building ----------

def compact(t: dict, member: str, doc: str, filed: str) -> dict:
    out = {"m": member, "d": doc, "o": t["owner"], "t": t["ticker"], "a": t["asset"][:120], "k": t["kind"],
           "x": t["type"], "dt": t["date"], "fd": filed, "lo": t["lo"], "hi": t["hi"]}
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


def read_house_scan(f: dict, tickers: TickerMap) -> tuple[str, list[dict]]:
    with tempfile.TemporaryDirectory() as td:
        pdf = Path(td) / "f.pdf"
        pdf.write_bytes(fetch_pdf(f))
        trades = read_scan(pdf, date.fromisoformat(f["filed"]))
    if trades is None:
        return "paper", []
    classify_all(trades, tickers)
    return "read", trades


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


RETURN_TICKERS = 1500    # stocks to price for "stock since the trade" (the featured members' always included)


def add_returns(trades: list[dict]) -> int:
    """Set r (the stock's move from the trade date to the latest close) and rs (the S&P 500's over the
    same days) on stock and option trades. Returns how many trades got one."""
    from collections import Counter

    import pandas as pd
    import yfinance as yf

    use = [t for t in trades if t.get("t") and t.get("dt") and t["k"] in ("stock", "option")
           and re.fullmatch(r"[A-Z]{1,5}(-[A-Z])?", t["t"])]
    if not use:
        return 0
    counts = Counter(t["t"] for t in use)
    pick = {t["t"] for t in use if t["m"] in FEATURED} | {k for k, _ in counts.most_common(RETURN_TICKERS)}
    first = max(date.fromisoformat(min(t["dt"] for t in use)), date.today() - timedelta(days=800))
    start = (first - timedelta(days=10)).isoformat()
    try:
        px = yf.download(sorted(pick | {"SPY"}), start=start, auto_adjust=True, progress=False, threads=True)["Close"]
    except Exception as e:
        print(f"  congress: prices unavailable ({e})", file=sys.stderr)
        return 0
    if isinstance(px, pd.Series):
        px = px.to_frame()
    series = {c: px[c].dropna() for c in px.columns}
    spy = series.get("SPY")
    if spy is None or spy.empty:
        return 0
    n = 0
    for t in use:
        s = series.get(t["t"])
        if s is None or len(s) < 2:
            continue
        when = pd.Timestamp(t["dt"])
        if when < s.index[0]:
            continue
        p0, p1 = s.asof(when), s.iloc[-1]
        q0, q1 = spy.asof(when), spy.iloc[-1]
        if p0 and p0 > 0 and q0 and q0 > 0:
            t["r"], t["rs"] = round(float(p1 / p0 - 1), 4), round(float(q1 / q0 - 1), 4)
            n += 1
    return n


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
            f.update(status=c["status"], read_at=c.get("read_at"), trades=c["trades"])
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

    def attempt(f, fn, *args):
        try:
            return fn(f, *args)
        except Exception as e:
            print(f"  congress: {f['chamber']} {f['doc']} ({f['first']} {f['last']}): {e}", file=sys.stderr)
            return "error"

    results = []
    # 1. typed House filings, read in parallel (downloads are the slow part)
    house_todo = [f for f in todo if f["chamber"] == "house"]
    with ThreadPoolExecutor(max_workers=workers) as ex:
        first = list(ex.map(lambda f: (f, attempt(f, read_house_text)), house_todo))
    scans = [f for f, r in first if r is None]
    results += [(f, r) for f, r in first if r is not None]
    # 2. scans: OCR is CPU-bound, so one single-threaded tesseract per core
    if scans:
        print(f"  congress: reading {len(scans)} scanned filings with OCR", file=sys.stderr)
        with ThreadPoolExecutor(max_workers=max(1, min(os.cpu_count() or 2, 8))) as ex:
            results += list(ex.map(lambda f: (f, attempt(f, read_house_scan, tickers)), scans))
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
    # (a scanned row with no buy/sell mark can't be placed; prices are added fresh below)
    trades = [{k: v for k, v in t.items() if k not in ("r", "rs")} for f in kept for t in f["trades"] if t.get("x")]
    if tickers and tickers.complete:
        rematch([t for t in trades if t.get("ocr")], tickers)
    trades.sort(key=lambda t: (t["fd"], t["dt"] or ""), reverse=True)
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
                            "read_at": f.get("read_at")} for f in kept), key=lambda f: f["filed"], reverse=True),
        "trades": trades,
        "errors": sum(1 for f in filings if f.get("status") == "error"),
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, separators=(",", ":")))
    print(f"  congress: {len(trades)} trades from {len(kept)} filings by {len(used)} members "
          f"({doc['errors']} filings failed and will be retried)", file=sys.stderr)
    return doc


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
