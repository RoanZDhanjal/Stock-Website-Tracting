import json
from datetime import date

import numpy as np
import pytest

from pipeline import congress as C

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
        "AT&T INC 5 4% 02/15/2034 USD", "WALMART INC CMN", "ANTHROPIC PBC CMN CLASS A")]
    C.classify_all(rows, tm)
    assert [(r["kind"], r["ticker"]) for r in rows] == [("option", "WMT"), ("other", None), ("bond", None),
                                                        ("stock", "WMT"), ("other", None)]


def test_ocr_date_and_owner():
    filed = date(2026, 12, 10)
    assert C._ocr_date("11/09/26", filed) == "2026-11-09"
    assert C._ocr_date("11/69/26", filed) == "2026-11-09"     # a 0 read as 6
    assert C._ocr_date("41/02/26", filed) == "2026-11-02"     # a 1 read as 4
    assert C._ocr_date("12/23/26", filed) is None             # after the filing date: misread
    assert C._ocr_date("", filed) is None
    assert [C._ocr_owner(s) for s in ("DC", "pe", "oc", "SP", "sP", "<P", "JT", "")] == \
        ["child", "child", "child", "spouse", "spouse", "spouse", "joint", None]


def _grid_page(marks):
    """A synthetic scan: 21 column lines, a heading row with labels in every amount column, two data rows."""
    W, H = 2200, 1000
    ink = np.zeros((H, W), bool)
    cols = [142, 219, 580, 644, 684, 750, 818, 902, 1016, 1130, 1206, 1280, 1344, 1407, 1468, 1543, 1614, 1696, 1848, 1926, 2103]
    rows = [300, 360, 424, 488, 552]
    for y in rows:
        ink[y:y + 2, cols[0]:cols[-1]] = True
    for x in cols:
        ink[rows[0]:rows[-1], x:x + 2] = True
    for k in range(9, 19):          # heading labels like "$1,001 - $15,000"
        ink[320:340, cols[k] + 12:cols[k] + 50:3] = True
    for r, ks in enumerate(marks):
        top = rows[r + 1]
        for k in ks:                # an "x": two short diagonals
            x0, y0 = cols[k] + 20, top + 30
            for i in range(14):
                ink[y0 + i, x0 + i:x0 + i + 3] = True
                ink[y0 + i, x0 + 13 - i:x0 + 16 - i] = True
    return ink


def test_grid_rows_finds_marks_and_skips_headings():
    rows = C.grid_rows(_grid_page([{2, 9}, {3, 6, 12}]))
    assert len(rows) >= 2
    data = [r for r in rows if r["marks"]]
    assert [sorted(r["marks"]) for r in data] == [[2, 9], [3, 6, 12]]
    assert len(rows[0]["cols"]) == 21
    assert C.grid_rows(np.zeros((800, 1500), bool)) == []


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
