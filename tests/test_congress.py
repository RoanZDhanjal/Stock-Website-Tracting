import json
from datetime import date, timedelta

import numpy as np
import pytest

from pipeline import congress as C
from pipeline import quotes
from pipeline import scan_dates as D

# pdftotext -layout output of an electronic House PTR (trimmed), with a page break mid-transaction.
HOUSE_TEXT = """
                                                                                                                             Filing ID #20033725
Name:                 Hon. Nancy Pelosi
Status:               Member
State/District: CA11

ID        Owner Asset                                          Transaction Date                 Notification Amount                     Cap.
                                                               Type                             Date                                    Gains >
                                                                                                                                        $200?

          SP          Alphabet Inc. - Class A Common           P                 12/30/2025 12/30/2025           $250,001 -
                      Stock (GOOGL) [OP]                                                                         $500,000
                      F      S      : New
                      D           : Purchased 20 call options with a strike price of $150 and an expiration date of 1/15/27.


     SP    NVIDIA Corporation - Common Stock S (partial)              12/24/2025 12/24/2025           $1,000,001 -
           (NVDA) [ST]                                                                                $5,000,000
           F       S     : New
           D           : Sold 20,000 shares.


           SP         Tempus AI, Inc. - Class A Common         P                 01/16/2026 01/16/2026           $50,001 -
ID         Owner Asset                                            Transaction Date                 Notification Amount                 Cap.
                                                                  Type                             Date                                Gains >
                                                                                                                                       $200?
                      Stock (TEM) [ST]                                                                                $100,000
                     F     S         : New
                     D             : Exercised 50 call options purchased 1/14/25 (5,000 shares) at a strike price of $20 with an expiration date of
                     1/16/26.


           SP         Versant Media Group, Inc. - Class A         E                 01/02/2026 01/02/2026             $15.00
                      Common Stock (VSNT) [ST]
                     F      S      : New

           SP          REOF XXX, LLC [AB]                        P                 09/08/2026 09/08/2026             $500,001 -
                                                                                                                     $1,000,000
                       F      S      : New
                       D           : Investment in LLC which is acquiring and managing a commercial office property.

* For the complete list of asset type abbreviations, please visit https://fd.house.gov/reference/asset-type-codes.aspx.
"""

SENATE_HTML = """<table class="table table-striped"><thead><tr class="header"><th>#</th></tr></thead><tbody>
<tr><td>1</td><td> 11/25/2026 </td><td>Joint</td><td> -- </td>
<td> Florida State Transportation Revenue Bond <div class="text-muted"><em>Rate/Coupon:</em> 5.0%</div></td>
<td>Municipal Security</td><td>Purchase</td><td>$15,001 - $50,000</td><td>--</td></tr>
<tr><td>2</td><td>11/20/2026</td><td>Spouse</td><td><a href="https://finance.yahoo.com/q?s=BRK.B" target="_blank">BRK.B</a></td>
<td>Berkshire Hathaway Inc. Class B</td><td>Stock</td><td>Sale (Partial)</td><td>$1,001 - $15,000</td><td>Rebalance</td></tr>
</tbody></table>"""


def test_amount_range():
    assert C.amount_range("$1,001 - $15,000") == (1001, 15000)
    assert C.amount_range("$1,000,001 -\n $5,000,000") == (1000001, 5000000)
    assert C.amount_range("Over $50,000,000") == (50000001, None)
    assert C.amount_range("$15.00") == (15, 15)
    assert C.amount_range("$500,001 -") == (500001, None)
    assert C.amount_range("") == (None, None)


def test_side():
    assert [C.side(x) for x in ("P", "S", "S (partial)", "E", "Purchase", "Sale (Full)", "Sale (Partial)", "Exchange")] == \
        ["buy", "sell", "sell_part", "exchange", "buy", "sell", "sell_part", "exchange"]


def test_parse_house_text():
    t = C.parse_house_text(HOUSE_TEXT)
    assert [x["ticker"] for x in t] == ["GOOGL", "NVDA", "TEM", "VSNT", None]
    g, n, tem, vsnt, reof = t
    assert g == {**g, "owner": "spouse", "type": "buy", "date": "2025-12-30", "lo": 250001, "hi": 500000, "kind": "option",
                 "asset": "Alphabet Inc. - Class A Common Stock"}
    assert g["note"].startswith("Purchased 20 call options")
    assert (n["type"], n["kind"], n["lo"], n["hi"]) == ("sell_part", "stock", 1000001, 5000000)
    # the page break's repeated headings don't leak into the asset name; the band's top is on the next page
    assert tem["asset"] == "Tempus AI, Inc. - Class A Common Stock" and tem["hi"] == 100000
    assert tem["note"].endswith("1/16/26.")
    assert (vsnt["type"], vsnt["lo"], vsnt["hi"]) == ("exchange", 15, 15)
    assert (reof["kind"], reof["asset"], reof["hi"]) == ("other", "REOF XXX, LLC", 1000000)


def test_parse_senate_html():
    bond, brk = C.parse_senate_html(SENATE_HTML)
    assert (bond["owner"], bond["kind"], bond["ticker"], bond["type"], bond["lo"]) == ("joint", "bond", None, "buy", 15001)
    assert bond["asset"] == "Florida State Transportation Revenue Bond"
    assert (brk["owner"], brk["ticker"], brk["kind"], brk["type"], brk["date"], brk["note"]) == \
        ("spouse", "BRK-B", "stock", "sell_part", "2026-11-20", "Rebalance")


def test_ticker_map_matches_form_spellings():
    tm = C.TickerMap([("NVIDIA CORP", "NVDA"), ("Alphabet Inc.", "GOOGL"), ("AMAZON COM INC", "AMZN"),
                      ("CORNING INC /NY", "GLW"), ("SCHWAB CHARLES CORP", "SCHW"), ("ESTEE LAUDER COMPANIES INC", "EL"),
                      ("NETFLIX INC", "NFLX"), ("QUALCOMM INC/DE", "QCOM"), ("NIKE, Inc.", "NKE")])
    assert tm.lookup("NVIDIA CORPORATION CMN") == "NVDA"
    assert tm.lookup("ALPHABETINC CMN CLASS C") == "GOOGL"        # OCR glued the words
    assert tm.lookup("AMAZON COM INC CMN") == "AMZN"
    assert tm.lookup("CORNING INCORPORATED CMN") == "GLW"          # the SEC's "/NY" suffix
    assert tm.lookup("CHARLES SCHWAB CORPORATION CMN") == "SCHW"   # words in another order
    assert tm.lookup("ESTEE LAUDER COS INC CL ACMN CLASSA") == "EL"
    assert tm.lookup("NIKE CLASS B CMN CLASS 8") == "NKE"
    assert tm.lookup("INTERNATIONAL BUS MACH CORP COM USD0.20") == "IBM"   # alias
    assert tm.lookup("NETFUX INC CMN", fuzzy=False) is None
    tm.lookup("NETFLIX INC CMN")
    assert tm.lookup("NETFUX INC CMN") == "NFLX"                  # an OCR typo, close to a name already read
    assert tm.lookup("TOTALLY UNKNOWN WIDGETS CMN") is None


def test_ticker_map_does_not_guess():
    tm = C.TickerMap([("BIMINI CAPITAL MANAGEMENT, INC.", "BMNM"), ("EMCOR GROUP INC", "EME"), ("AMCOR PLC", "AMCR"),
                      ("INTERNATIONAL FLAVORS & FRAGRANCES INC", "IFF"), ("PROCTER & GAMBLE Co", "PG")])
    assert tm.lookup("MA! CAPITAL MANAGEMENT") is None               # another firm with the same ending
    assert tm.lookup("SMCOR") is None                                # as close to EMCOR as to AMCOR
    assert tm.lookup("INTLFLAVORS & FRAGRANCE CMN") == "IFF"         # junk glued to the front
    tm.lookup("THE PROCTER & GAMBLE COMPANY CMN")
    assert tm.lookup("FHE PRUCIER & GAMBLE COMPANY CMN") == "PG"


def test_ticker_map_tells_similar_companies_apart():
    tm = C.TickerMap([("ZEBRA TECHNOLOGIES CORP", "ZBRA"), ("Zoetis Inc.", "ZTS"), ("NEWS CORP", "NWSA"), ("BALL Corp", "BALL"),
                      ("ORACLE CORP", "ORCL"), ("VERTEX PHARMACEUTICALS INC / MA", "VRTX"), ("Vertex, Inc.", "VERX"),
                      ("RH", "RH"), ("CRH PUBLIC LTD CO", "CRH"), ("Compass, Inc.", "COMP"), ("COMPASS GROUP PLC/ADR", "CMPGY"),
                      ("UBER TECHNOLOGIES, INC", "UBER"), ("BWX Technologies, Inc.", "BWXT"), ("NIKE, Inc.", "NKE"),
                      ("CARNIVAL CORP LTD", "CCL"), ("TJX COMPANIES INC /DE/", "TJX"), ("DOW INC.", "DOW"), ("LOWES COMPANIES INC", "LOW")])
    for a in ("ORACLE CORPORATION CMN", "ZEBRA TECHNOLOGIES", "UBER TECHNOLOGIES INC", "ZOETIS INC CMN CLASS A"):
        assert tm.lookup(a)
    assert tm.lookup("AKAMA! TECHNOLOGIES, INC. CMN") is None        # not Zebra Technologies
    assert tm.lookup("NEWS CORPORATION CMNCLASSA") == "NWSA"         # not Zoetis
    assert tm.lookup("BALLCORPORATIONCMN") == "BALL"                 # not Oracle Corporation
    assert tm.lookup("VERTEX PHARMACEUTICALS INCORPO CMN") == "VRTX"
    assert tm.lookup("CRH PUBLIC LIMITED COMPANY CMN") == "CRH" and tm.lookup("ZRH PLC") is None
    assert tm.lookup("COMPASS GROUP PLC SPONSORED ADR CMN") == "CMPGY" and tm.lookup("COMPASS INC CMN CLASS A") == "COMP"
    assert tm.lookup("BYWX TECHNOLOGIES INC CMN") == "BWXT"          # not Uber Technologies
    assert tm.lookup("NIKECLASSBCMNCLASSB") == "NKE" and tm.lookup("CARNIVALCORPORATIONCMN") == "CCL"
    assert tm.lookup("TIX COMPANIES INC (NEW) CMN") == "TJX"
    assert tm.lookup("BOW INC CMN") is None                          # too short to guess at



def test_rematch_fixes_saved_scans():
    tm = C.TickerMap([("BIMINI CAPITAL MANAGEMENT, INC.", "BMNM"), ("NETFLIX INC", "NFLX")])
    saved = [{"a": "MA! CAPITAL MANAGEMENT", "t": "BMNM", "k": "stock", "ocr": 1},
             {"a": "NETFUX INC CMN", "t": None, "k": "other", "ocr": 1},
             {"a": "NETFLIX INC CMN", "t": "NFLX", "k": "stock", "ocr": 1},
             {"a": "CALL/NFLX @ 90", "t": "NFLX", "k": "option", "n": "CALL/NFLX @ 90", "ocr": 1}]
    C.rematch(saved, tm)
    assert [(t["t"], t["k"]) for t in saved] == [(None, "other"), ("NFLX", "stock"), ("NFLX", "stock"), ("NFLX", "option")]
    assert saved[3]["n"] == "CALL/NFLX @ 90" and "n" not in saved[0]


def test_classify_scan():
    tm = C.TickerMap([("WALMART INC", "WMT"), ("AT&T INC", "T")])
    rows = [{"asset": a, "ticker": None, "kind": None, "note": ""} for a in (
        "CALL/WMT FLEX EURO PM @ 117.5 EXP 11/06/2026", "UBS AG LINKED TO S&P 500 INDEX",
        "AT&T INC 5 4% 02/15/2034 USD", "WALMART INC CMN", "ANTHROPIC PBC CMN CLASS A", "WALMART INC UNKED TO BASKET OF INDICES",
        "WALMART FINANCE LLC LINKEDTO S&P SOO", "KANE CNTY ILL CMNTY UNIT SCH DIST", "NORTHERN INTERMED TAX EXEMPT FUND")]
    C.classify_all(rows, tm)
    assert [(r["kind"], r["ticker"]) for r in rows] == [("option", "WMT"), ("other", None), ("bond", None),
                                                        ("stock", "WMT"), ("other", None), ("other", None),
                                                        ("other", None), ("bond", None), ("fund", None)]


def test_ocr_date_and_owner():
    filed = date(2026, 12, 10)
    assert C._ocr_date("11/09/26", filed) == "2026-11-09"
    assert C._ocr_date("11/69/26", filed) == "2026-11-09"     # a 0 read as 6
    assert C._ocr_date("41/02/26", filed) == "2026-11-02"     # a 1 read as 4
    assert C._ocr_date("12/23/26", filed) is None             # after the filing date: misread
    assert C._ocr_date("", filed) is None
    assert [C._ocr_owner(s) for s in ("DC", "pe", "oc", "SP", "sP", "<P", "JT", "")] == \
        ["child", "child", "child", "spouse", "spouse", "spouse", "joint", None]


COLS = [142, 219, 580, 644, 684, 750, 818, 902, 1016, 1130, 1206, 1280, 1344, 1407, 1468, 1543, 1614, 1696, 1848, 1926, 2103]


def _write_date(ink, day: date, right: int, bottom: int):
    """Print a date in the typeface of the scanned pages, 18 px tall, ending at `right`."""
    for ch, x in zip(day.strftime("%m/%d/%y"), D.CENTRES):
        shape = D.SHAPES[10 if ch == "/" else int(ch)] > 0.5
        x0 = int(round(right - D.CENTRES[-1] - 7 + x - 6))
        ink[bottom - 18:bottom, x0:x0 + 12] |= shape


def _grid_page(rows, lines=True):
    """A synthetic scan: 21 column lines, a heading row with words in every amount column, then one row
    per (marked columns, trade date, date notified)."""
    ink = np.zeros((420 + 64 * len(rows), 2200), bool)
    top, bottom = 300, 360 + 64 * len(rows)
    for y in [top] + [360 + 64 * k for k in range(len(rows) + 1)]:
        ink[y:y + 2, COLS[0]:COLS[-1]] = True
    for x in COLS:
        ink[top:bottom, x:x + 2] = True
    for k in range(7, 19):          # headings like "MM/DD/YY" and "$1,001 - $15,000"
        ink[325:343, COLS[k] + 10:COLS[k] + 56:3] = True
    for r, (marks, when, notified) in enumerate(rows):
        low = 360 + 64 * r + 50
        for k in marks:             # an "x": two short diagonals
            x0, y0 = COLS[k] + 20, low - 15
            for i in range(14):
                ink[y0 + i, x0 + i:x0 + i + 3] = True
                ink[y0 + i, x0 + 13 - i:x0 + 16 - i] = True
        _write_date(ink, when, COLS[8] - 3, low)
        _write_date(ink, notified, COLS[9] - 3, low)
    return ink


def test_scanned_grid_rows_marks_and_dates():
    filed = date(2026, 12, 10)
    want = [({2, 9}, date(2026, 11, 9), date(2026, 12, 2)), ({3, 6, 12}, date(2026, 11, 30), date(2026, 12, 2))]
    page = _grid_page(want)
    assert C.grid_cols(page) == pytest.approx(COLS, abs=3)
    (rows,) = C.find_rows([page])
    assert [set(r["marks"]) for r in rows] == [m for m, *_ in want]      # and no row for the headings
    assert C._read_dates(page, rows, (7, 8), "0123456789/", filed) == [(a.isoformat(), b.isoformat()) for _, a, b in want]
    assert C.find_rows([np.zeros((800, 1500), bool)]) == [[]]


def test_every_date_reads_back():
    filed = date(2026, 3, 9)
    for back in range(0, 76):
        day = filed - timedelta(days=back)
        cell = np.zeros((28, 118), bool)
        _write_date(cell, day, 112, 23)
        cell[:, 115:117] = True             # the table's line beside it
        # nothing trades at a weekend, so a trade date there needs the second reading to agree
        assert D.read_page([(cell, cell)], filed, lambda row, k: day) == [(day, day)]
        if day.weekday() < 5:
            assert D.read_page([(cell, cell)], filed) == [(day, day)]


def _form_date(text: str):
    """A date in the typeface of the House's own form, one or two digits for the month and day."""
    ink, x = np.zeros((34, 178), bool), 24.0
    for k, ch in enumerate(text):
        if ch.isdigit():
            if k:
                x += (D.STEP if text[k - 1].isdigit() else D.ACROSS[0])
            ink[8:26, int(round(x)):int(round(x)) + 12] |= D.FORM_SHAPES[int(ch)] > 0.5
        else:                                           # a slash
            for i in range(20):
                ink[7 + i, int(x + 18 - i * 0.3):int(x + 20 - i * 0.3)] = True
    return ink


def test_dates_on_the_house_form():
    filed = date(2026, 3, 10)
    for back in range(0, 76):
        day = filed - timedelta(days=back)
        for text in (f"{day:%m/%d/%Y}", f"{day.month}/{day.day}/{day.year}"):
            far = D.form_distances(_form_date(text), filed)
            assert int(far.argmin()) == back, text


def test_a_page_covers_one_month_of_weekdays():
    """A 6 that looks like a 5 can't move one trade a month back, or a trade onto a weekend."""
    filed = date(2026, 7, 6)
    back = lambda m, d: (filed - date(2026, m, d)).days
    def far(**days):
        f = np.full(D.LONGEST + 1, 5.0)
        for k, v in days.items():
            f[back(*map(int, k[1:].split("_")))] = v
        return f
    told = far(d7_1=0.1)
    page = [(far(**{f"d6_{d}": 0.1}), told) for d in (1, 2, 3, 4, 5, 8)]
    page += [(far(d5_29=0.30, d6_29=0.34), told), (far(d6_7=0.30, d6_9=0.32), told), (far(d5_4=0.10, d6_4=0.90), told)]
    got = [when for when, _ in D.read_page(page, filed, measure=lambda f, _: f)]
    assert got[-3:] == [date(2026, 6, 29), date(2026, 6, 9), date(2026, 5, 4)]      # a clear late trade stays


def test_a_date_that_is_a_near_tie_needs_a_second_reading():
    filed = date(2026, 7, 6)
    far = np.full(D.LONGEST + 1, 5.0)
    far[6], far[37] = 0.30, 0.32                         # 06/30 and 05/30
    ok = np.ones(len(far), bool)
    same = np.zeros(len(far))
    assert D._pick(far, None, ok, same) is None
    assert D._pick(far, 37, ok, same) == 37 and D._pick(far, 12, ok, same) is None
    assert D._pick(far, None, np.arange(len(far)) >= 10, same) == 37      # a trade can't be after its notice
    assert D.read_page([(np.zeros((28, 118), bool),) * 2], filed) == [(None, None)]


def test_the_two_paper_forms_are_told_apart():
    """The second form has fewer columns; read with the first one's layout, every trade came out wrong."""
    page = _grid_page([({2, 9}, date(2026, 11, 9), date(2026, 12, 2))] * 6)
    assert C.form_rows(page) == []


def test_a_badly_misread_scan_is_not_published():
    good = {"type": "buy", "lo": 1001, "date": "2026-11-09"}
    assert C.believable([]) and C.believable([good] * 20)
    assert not C.believable([good] * 10 + [{**good, "type": "exchange"}] * 10)
    assert not C.believable([good] * 10 + [{**good, "date": None}] * 5)


def test_impossible_and_unreadable_dates_are_not_shown_as_the_trade_date():
    t = {"owner": "self", "ticker": "SBAC", "asset": "SBA", "kind": "stock", "type": "buy", "lo": 1001, "hi": 15000}
    slip = C.compact({**t, "date": "2028-02-23", "notified": "2026-12-02"}, "M", "1", "2026-12-22")
    assert (slip["dt"], slip["wd"], slip["nd"]) == (None, "2028-02-23", "2026-12-02")
    blur = C.compact({**t, "date": None, "notified": "2026-12-02", "ocr": True}, "M", "1", "2026-12-22")
    assert blur["dt"] is None and blur["nd"] == "2026-12-02" and "wd" not in blur
    assert "nd" not in C.compact({**t, "date": "2026-11-20", "notified": "2026-12-02"}, "M", "1", "2026-12-22")


def _filing(doc, filed, names, **more):
    return {"doc": doc, "m": "B", "filed": filed, "trades": [
        {"dt": "2026-11-0" + n[-1], "o": "self", "t": n[:-1], "a": n, "x": "buy", "lo": 1001} for n in names], **more}


def test_corrected_reports_count_once():
    first = _filing("a", "2026-12-22", ["AA1", "BB2", "CC3", "DD4"])
    fixed = _filing("b", "2026-12-22", ["AA1", "BB2", "CC3", "DD5"], amendment=True)
    later = _filing("c", "2026-12-23", ["AA1", "EE1", "EE1", "FF2", "GG3"])
    assert C.drop_repeats([fixed, later, first]) == 5
    assert first["trades"] == [] and first["by"] == "b"
    assert [t["a"] for t in fixed["trades"]] == ["AA1", "BB2", "CC3", "DD5"] and "by" not in fixed
    assert [t["a"] for t in later["trades"]] == ["EE1", "EE1", "FF2", "GG3"]       # two lots on one day are two trades


def test_returns_come_from_batched_prices(monkeypatch):
    closes = {"SPY": (["2026-11-20", "2026-12-21"], [100.0, 110.0]), "NVDA": (["2026-11-20", "2026-12-21"], [50.0, 60.0])}
    monkeypatch.setattr(quotes, "daily_closes", lambda symbols: closes)
    base = {"m": "B", "k": "stock"}
    rows = [{**base, "t": "NVDA", "dt": "2026-11-22"},                      # a Sunday: Friday's close
            {**base, "t": "GONE", "dt": "2026-11-20", "r": 0.5, "rs": 0.1},  # no prices today: the last ones stay
            {**base, "t": "NVDA", "dt": None}]
    assert C.add_returns(rows) == 1
    assert (rows[0]["r"], rows[0]["rs"]) == (0.2, 0.1) and rows[1]["r"] == 0.5 and "r" not in rows[2]
    monkeypatch.setattr(quotes, "daily_closes", lambda symbols: {})
    assert C.add_returns(rows) == 0 and rows[0]["r"] == 0.2


LEGIS = [
    {"id": {"bioguide": "P000197"}, "name": {"first": "Nancy", "last": "Pelosi", "official_full": "Nancy Pelosi"},
     "terms": [{"type": "rep", "state": "CA", "district": 11, "party": "Democrat"}]},
    {"id": {"bioguide": "T000278"}, "name": {"first": "Tommy", "last": "Tuberville", "official_full": "Tommy Tuberville"},
     "terms": [{"type": "sen", "state": "AL", "party": "Republican"}]},
    {"id": {"bioguide": "S000001"}, "name": {"first": "Rick", "last": "Scott"}, "terms": [{"type": "sen", "state": "FL", "party": "Republican"}]},
    {"id": {"bioguide": "S000002"}, "name": {"first": "Tim", "last": "Scott"}, "terms": [{"type": "sen", "state": "SC", "party": "Republican"}]},
]


def test_members_match_house_seats_and_senators():
    m = C.Members(LEGIS)
    assert m.house({"first": "Nancy", "last": "Pelosi", "state_dst": "CA11"}) == "P000197"
    assert m.info["P000197"] == {"id": "P000197", "name": "Nancy Pelosi", "chamber": "house", "party": "D", "state": "CA", "district": 11}
    assert m.senate({"first": "Thomas H", "last": "Tuberville"}) == "T000278"
    assert m.senate({"first": "Timothy", "last": "Scott"}) == "S000002"
    gone = m.house({"first": "Jane", "last": "Doe", "state_dst": "TX07"})       # left Congress
    assert gone == "H-TX07-doe" and m.info[gone]["former"] and m.info[gone]["party"] == "?"


def test_load_cache_keeps_newest_read_and_skips_old_parser(tmp_path):
    a, b, old = tmp_path / "a.json", tmp_path / "b.json", tmp_path / "old.json"
    f = {"doc": "1", "m": "P000197", "chamber": "house", "filed": "2026-12-01", "url": "u", "status": "read", "n": 1, "v": C.PARSER}
    a.write_text(json.dumps({"parser": C.PARSER, "filings": [{**f, "read_at": "2026-12-01"}], "trades": [{"d": "1", "t": "AAA"}]}))
    b.write_text(json.dumps({"parser": C.PARSER, "filings": [{**f, "read_at": "2026-12-02"}], "trades": [{"d": "1", "t": "BBB"}]}))
    old.write_text(json.dumps({"parser": C.PARSER - 1, "filings": [{**f, "doc": "2"}], "trades": []}))
    cache = C.load_cache([a, b, old, tmp_path / "missing.json"])
    assert list(cache) == ["1"] and cache["1"]["trades"] == [{"d": "1", "t": "BBB"}]


def test_build_keeps_a_chamber_when_its_source_is_down(tmp_path, monkeypatch):
    out = tmp_path / "congress.json"
    cached = {"doc": "20000001", "m": "P000197", "chamber": "house", "filed": "2026-12-01", "url": "u",
              "status": "read", "n": 1, "v": C.PARSER, "read_at": "2026-12-02", "first": "Nancy", "last": "Pelosi"}
    trade = {"m": "P000197", "d": "20000001", "o": "spouse", "t": "NVDA", "a": "NVIDIA", "k": "stock", "x": "buy",
             "dt": "2026-11-20", "fd": "2026-12-01", "lo": 1001, "hi": 15000}
    out.write_text(json.dumps({"parser": C.PARSER, "filings": [cached], "trades": [trade]}))
    monkeypatch.setattr(C, "get", lambda url, *a, **k: json.dumps(LEGIS).encode())

    def down(year):
        raise OSError("House site down")
    monkeypatch.setattr(C, "house_index", down)
    monkeypatch.setattr(C, "senate_filings", lambda since: ([], None))
    doc = C.build(today=date(2026, 12, 21), out=out, live_url=None, prices=False)
    assert [t["t"] for t in doc["trades"]] == ["NVDA"]
    assert doc["featured"] == ["P000197"] and doc["members"][0]["note"]
    assert json.loads(out.read_text())["filings"][0]["doc"] == "20000001"


def test_held_members_show_filings_but_no_trades(tmp_path, monkeypatch):
    out = tmp_path / "congress.json"
    cached = {"doc": "9116211", "m": "P000197", "chamber": "house", "filed": "2026-12-01", "url": "u",
              "status": "read", "n": 1, "v": C.PARSER, "read_at": "2026-12-02", "first": "Nancy", "last": "Pelosi"}
    trade = {"m": "P000197", "d": "9116211", "o": "spouse", "t": "NVDA", "a": "NVIDIA", "k": "stock", "x": "exchange",
             "dt": "2026-11-20", "fd": "2026-12-01", "lo": 1001, "hi": 15000}
    out.write_text(json.dumps({"parser": C.PARSER, "filings": [cached], "trades": [trade]}))
    monkeypatch.setattr(C, "HELD", {"P000197"})
    monkeypatch.setattr(C, "get", lambda url, *a, **k: json.dumps(LEGIS).encode())
    monkeypatch.setattr(C, "house_index", lambda year: (_ for _ in ()).throw(OSError("down")))
    monkeypatch.setattr(C, "senate_filings", lambda since: ([], None))
    doc = C.build(today=date(2026, 12, 21), out=out, live_url=None, prices=False)
    assert doc["trades"] == [] and doc["filings"][0]["status"] == "paper"
    assert doc["filings"][0]["v"] != C.PARSER      # read again once the member is no longer held


def test_owner_codes_are_told_apart_by_shape():
    from PIL import Image, ImageDraw, ImageFont
    font = ImageFont.load_default(size=20)

    def cell(code):
        im = Image.new("L", (76, 40), 255)
        ImageDraw.Draw(im).text((20, 8), code, fill=0, font=font)
        return np.array(im) < 128
    assert [C._owner(cell(c), "=F") for c in ("SP", "DC", "JT")] == ["spouse", "child", "joint"]
    assert C._owner(np.zeros((40, 76), bool), "sP") == "spouse"        # no clear letters: the text decides
    assert C._owner(np.zeros((40, 76), bool), "") is None


def test_each_stock_page_gets_its_own_small_file(tmp_path):
    import json
    (tmp_path / "summary.json").write_text(json.dumps({"stocks": [{"ticker": "NVDA"}, {"ticker": "KO"}]}))
    (tmp_path / "congress.json").write_text(json.dumps({"updated": "x", "members": [{"id": "A"}, {"id": "B"}], "trades": [
        {"t": "NVDA", "m": "A"}, {"t": "ZZZ", "m": "B"}, {"m": "B"}]}))
    (tmp_path / "congress").mkdir()
    (tmp_path / "congress" / "OLD.json").write_text("{}")
    assert C.split(tmp_path) == 1
    assert [p.name for p in (tmp_path / "congress").iterdir()] == ["NVDA.json"]
    d = json.loads((tmp_path / "congress" / "NVDA.json").read_text())
    assert d["members"] == [{"id": "A"}] and len(d["trades"]) == 1


def test_cache_keeps_the_latest_reading_when_one_has_no_time(tmp_path):
    """A filing listed but not read has no reading time, and may be in both saved files."""
    paths = []
    for k, at in enumerate((None, "2026-12-21T11:11:56+00:00", None)):
        paths.append(tmp_path / f"{k}.json")
        paths[-1].write_text(json.dumps({"parser": C.PARSER, "members": [], "filings": [{"doc": "1", "m": "A", "read_at": at, "v": C.PARSER}],
                                         "trades": [{"m": "A", "d": "1", "a": str(k)}]}))
    cache = C.load_cache(paths)
    assert [t["a"] for t in cache["1"]["trades"]] == ["1"]
