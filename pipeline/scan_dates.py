"""Reads the printed dates on the scanned pages some House members file: MM/DD/YY on spreadsheets,
and 8/3/2026, 08/03/2026 or 08-03-2026 on the House's own form.

General text recognition gets these small, broken-up digits wrong too often, and gives a wrong date
as calmly as a right one ("10/07" for "11/02"). But a trade must be reported within weeks, so a cell
can only hold one of a few dozen dates. Each of them is compared with the ink, digit by digit, and
the closest wins, if it wins clearly. scan_digits.json holds the average shape of each digit in the
two typefaces these pages use, learned from several thousand dates."""

import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np
from PIL import Image

HIGH, WIDE = 18, 12                                                     # size of a digit's shape
CENTRES = np.array([0, 13.2, 24.6, 36, 49.2, 60.83, 72.6, 85.8])        # of the 8 characters, at that height
SCALES = np.arange(0.90, 1.13, 0.02)                                    # some pages are stretched a little
SHAPES, FORM_SHAPES = (np.array([[[int(v) for v in row] for row in rows] for rows in face.values()]) / 9 for face in
                       json.loads(Path(__file__).with_name("scan_digits.json").read_text()).values())
STEP, ACROSS = 12.4, (24.5, 21.5, 19)       # on the form: from one digit to the next, and across a slash or a dash
USUAL, LONGEST = 75, 400        # days between trade and filing: nearly always, and at most
CLEAR = 0.05                    # how much closer the best date must be than the next
CLOSE = 0.13                    # and how close it must be


def blobs(ink) -> list[tuple]:
    """Connected patches of ink: (left, right, top, bottom, mask)."""
    h, w = ink.shape
    left, out = ink.tolist(), []
    for y in range(h):
        for x in range(w):
            if not left[y][x]:
                continue
            todo, pts = [(y, x)], []
            left[y][x] = False
            while todo:
                a, b = todo.pop()
                pts.append((a, b))
                for p in range(max(0, a - 1), min(h, a + 2)):
                    for q in range(max(0, b - 1), min(w, b + 2)):
                        if left[p][q]:
                            left[p][q] = False
                            todo.append((p, q))
            pts = np.array(pts)
            (y0, x0), (y1, x1) = pts.min(0), pts.max(0) + 1
            mask = np.zeros((y1 - y0, x1 - x0), bool)
            mask[pts[:, 0] - y0, pts[:, 1] - x0] = True
            out.append((int(x0), int(x1), int(y0), int(y1), mask))
    return out


def _longest(line) -> int:
    d = np.diff(np.concatenate(([0], line.astype(np.int8), [0])))
    starts, ends = np.where(d == 1)[0], np.where(d == -1)[0]
    return int((ends - starts).max()) if len(starts) else 0


def tidy(cell):
    """The date alone, HIGH pixels tall: table lines and specks removed. None if there isn't one."""
    cell = cell.copy()
    for x in range(cell.shape[1]):
        if _longest(cell[:, x]) >= cell.shape[0] * 0.85:
            cell[:, x] = False
    for y in range(cell.shape[0]):
        if _longest(cell[y]) >= 16:
            d = np.diff(np.concatenate(([0], cell[y].astype(np.int8), [0])))
            for a, b in zip(np.where(d == 1)[0], np.where(d == -1)[0]):
                if b - a >= 16:
                    cell[y, a:b] = False
    parts = [b for b in blobs(cell) if 11 <= b[3] - b[2] <= 30 and b[1] - b[0] >= 2]
    if not parts:
        return None
    middle = float(np.median([(b[2] + b[3]) / 2 for b in parts]))
    parts = sorted((b for b in parts if abs((b[2] + b[3]) / 2 - middle) <= 5), key=lambda b: b[0])
    if not parts:
        return None
    groups = [[parts[0]]]
    for b in parts[1:]:
        near = b[0] - max(p[1] for p in groups[-1]) <= 12
        groups[-1].append(b) if near else groups.append([b])
    parts = max(groups, key=lambda g: sum(int(b[4].sum()) for b in g))
    top, bottom = (int(np.median([b[k] for b in parts])) for k in (2, 3))
    x0, x1 = parts[0][0], max(b[1] for b in parts)
    img = np.zeros((bottom - top, x1 - x0), bool)
    for a, b, y0, _, mask in parts:
        for y, row in enumerate(mask, y0 - top):
            if 0 <= y < len(img):
                img[y, a - x0:b - x0] |= row
    size = (max(1, round(img.shape[1] * HIGH / img.shape[0])), HIGH)
    return np.asarray(Image.fromarray((img * 255).astype("uint8")).resize(size, Image.BILINEAR), float) / 255


def _days(filed: date, back: int) -> tuple[list[date], np.ndarray]:
    days = [filed - timedelta(k) for k in range(back + 1)]
    return days, np.array([[10 if c == "/" else int(c) for c in f"{d:%m/%d/%y}"] for d in days])


def distances(cell, filed: date):
    """How far the ink is from each date up to LONGEST days before the filing (0 is a perfect match),
    or None if the cell holds no date."""
    img = tidy(cell)
    if img is None or not 60 <= img.shape[1]:
        return None
    img = img[:, -135:]
    wide = img.shape[1]
    page = np.pad(img, ((0, 0), (24, 40)))
    windows = []
    for scale in SCALES:
        for x in range(max(1, int(wide - CENTRES[-1] * scale)) + 3):
            at = np.round(24 + x + CENTRES * scale - WIDE / 2).astype(int)
            if at[-1] + WIDE <= page.shape[1]:
                windows.append([page[:, a:a + WIDE] for a in at])
    if not windows:
        return None
    fit = ((np.array(windows)[:, :, None] - SHAPES[None, None]) ** 2).mean((3, 4))      # place, character, shape
    _, chars = _days(filed, LONGEST)
    return fit[:, np.arange(8)[None, :], chars].sum(-1).min(0)


def form_distances(cell, filed: date):
    """`distances` for the House form, where the year has four digits, the month and day may have one, and
    the date is as wide as its digits make it."""
    img = tidy(cell)
    if img is None or not 60 <= img.shape[1]:
        return None
    page = np.pad(img, ((0, 0), (WIDE, WIDE)))
    days = [filed - timedelta(k) for k in range(LONGEST + 1)]
    best = np.full(len(days), np.inf)
    for month, day in ((2, 2), (1, 1), (1, 2), (2, 1)):
        n = month + day + 4
        fits = [k for k, d in enumerate(days) if (month == 2 or d.month < 10) and (day == 2 or d.day < 10)]
        digits = np.array([[int(c) for c in f"{days[k].month:0{month}}{days[k].day:0{day}}{days[k].year}"] for k in fits])
        for across in ACROSS:
            gaps = np.array([across if k in (month, month + day) else STEP for k in range(1, n)])
            scale = (img.shape[1] - 11) / gaps.sum()
            if not 0.88 <= scale <= 1.12:
                continue
            at = np.concatenate(([0], gaps.cumsum())) * scale + 5.5 + WIDE
            fit = np.min([[((page[:, a:a + WIDE] - FORM_SHAPES) ** 2).mean((1, 2)) for a in np.round(at - WIDE / 2 + slip).astype(int)]
                          for slip in (-2, -1, 0, 1, 2)], axis=0)       # digit, shape
            far = fit[np.arange(n)[None, :], digits].mean(1) * 8
            best[fits] = np.minimum(best[fits], far)
    return best if np.isfinite(best).any() else None


def _pick(far, second, usable, unlikely):
    """Index of the date that wins clearly among the usable ones, or that `second` (another reading of
    the same cell, as an index) singles out from a near tie. None if neither. The more unlikely a date, the
    better it must match."""
    if far is None or not usable.any():
        return None
    far = np.where(usable, far, np.inf) + 0.1 * unlikely
    best = int(far.argmin())
    if far[best] / 8 > CLOSE:
        return best if best == second else None
    near = np.where(far < far[best] + CLEAR)[0]
    if len(near) == 1:
        return best
    return second if second in near else None


def _month(far: list, months, unlikely):
    """The month nearly all dates in a column fall in (a filing covers one month's trades), or None."""
    best = [months[int((f + 0.1 * unlikely).argmin())] for f in far if f is not None and f.min() / 8 <= CLOSE]
    top = max(set(best), key=best.count) if best else None
    return top if len(best) >= 5 and best.count(top) >= 0.6 * len(best) else None


def read_page(cells: list, filed: date, again=lambda row, which: None, measure=distances) -> list[tuple]:
    """(trade date, date notified) for each row of a page, from the ink of the two cells; None for one that
    can't be read. `again(row, 0 or 1)` gives a second reading of a cell, as a date or None, and is only
    asked in a near tie."""
    far = [[measure(cell, filed) for cell in pair] for pair in cells]
    days, _ = _days(filed, LONGEST)
    index = np.arange(len(days))
    months = np.array([d.year * 12 + d.month for d in days])
    late = (index > USUAL) * 1                                          # an unusually late report
    unlikely = []
    for k in (0, 1):
        month = _month([f[k] for f in far], months, late)
        unlikely.append(late + (months != month) if month else late)
    unlikely[0] = unlikely[0] + np.array([d.weekday() >= 5 for d in days])      # markets are shut at weekends
    out = []
    for row, pair in enumerate(far):
        got = [None, None]
        for k in (1, 0):
            usable = index >= got[1] if k == 0 and got[1] is not None else index >= 0       # no trade after its notice
            got[k] = _pick(pair[k], None, usable, unlikely[k])
            if got[k] is None and pair[k] is not None:
                second = again(row, k)
                if second and 0 <= (filed - second).days <= LONGEST:
                    got[k] = _pick(pair[k], (filed - second).days, usable, unlikely[k])
        out.append(tuple(None if g is None else days[g] for g in got))
    return out
