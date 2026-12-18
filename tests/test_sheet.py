import json

import pytest

from pipeline import build, sheet

SHEET_CSV = (
    "Category,Company,Ticker,Approx. size,Sector,Main growth driver,Projected growth (%),Metric,"
    "Forecast period,Forecast detail / why it's on the list,Main risk,Source,Source date\n"
    'AI chips & hardware,Micron Technology,MU,Mega,Semis,HBM,107,Revenue,FY2027,"Big, growing",Cyclical,TIKR,Oct 2026\n'
    "AI chips & hardware,Broadcom,avgo ,Mega,Semis,Custom chips,100%,AI revenue,2027,x,y,z,Oct 2026\n"
    ",,,,,,,,,,,,\n"
    "Healthcare,Duplicate,MU,,,,,,,,,,\n"
    "Healthcare,Bad,Apple Inc,,,,,,,,,,\n"
    ",New Co,ZZZ,,,,,,,,,,\n"
)


def test_parse_rows_maps_sheet_headers():
    rows, warnings = sheet.parse_rows(SHEET_CSV)
    assert [r["ticker"] for r in rows] == ["MU", "AVGO", "ZZZ"]
    mu = rows[0]
    assert mu["company"] == "Micron Technology" and mu["thesis"] == "Big, growing" and mu["size"] == "Mega"
    assert mu["projected_growth"] == "107" and rows[1]["projected_growth"] == "100"
    assert rows[2]["category"] == "Other" and rows[2]["projected_growth"] == ""
    assert len(warnings) == 2 and "duplicate" in warnings[0] and "Apple Inc" in warnings[1]


def test_parse_rows_handles_reordered_and_short_columns():
    rows, _ = sheet.parse_rows("Symbol,Name\nnvda,Nvidia\n")
    assert rows[0]["ticker"] == "NVDA" and rows[0]["company"] == "Nvidia" and rows[0]["sector"] == ""


@pytest.mark.parametrize("text", ["", "Company,Sector\nNvidia,Semis\n", "Ticker,Company\n,\n"])
def test_parse_rows_rejects_unusable_sheets(text):
    with pytest.raises(ValueError):
        sheet.parse_rows(text)


def test_sign_in_page_is_not_csv(monkeypatch):
    class Resp:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return b"<!DOCTYPE html><html>Sign in</html>"
    monkeypatch.setattr(sheet.urllib.request, "urlopen", lambda *a, **k: Resp())
    with pytest.raises(ValueError, match="Anyone with the link"):
        sheet.fetch_text("https://example.invalid")


def test_csv_urls_prefer_exact_export():
    urls = sheet.csv_urls({"id": "abc", "gid": 7, "tab": "Growth Stocks"})
    assert urls[0].endswith("/abc/export?format=csv&gid=7")
    assert urls[1].endswith("gviz/tq?tqx=out:csv&sheet=Growth%20Stocks")


def test_research_list_uses_sheet_then_falls_back(tmp_path, monkeypatch):
    cfg = tmp_path / "cfg.json"
    cfg.write_text(json.dumps({"id": "abc", "gid": 1}))
    backup = tmp_path / "watchlist.csv"
    sheet.write_csv([{c: "" for c in sheet.COLUMNS} | {"ticker": "AAA", "company": "A", "category": "X",
                                                        "projected_growth": "50"}], backup)

    monkeypatch.setattr(sheet, "fetch_text", lambda url, timeout=30: SHEET_CSV)
    rows, src = build.load_research_list(config=cfg, backup=backup)
    assert src == "sheet" and len(rows) == 3 and rows[0]["projected_growth"] == pytest.approx(1.07)

    def boom(url, timeout=30):
        raise OSError("offline")
    monkeypatch.setattr(sheet, "fetch_text", boom)
    rows, src = build.load_research_list(config=cfg, backup=backup)
    assert src == "file" and [r["ticker"] for r in rows] == ["AAA"] and rows[0]["projected_growth"] == 0.5

    rows, src = build.load_research_list(use_sheet=False, config=cfg, backup=backup)
    assert src == "file"


def test_committed_backup_matches_sheet_columns():
    rows = build.load_watchlist()
    assert len(rows) >= 50 and set(sheet.COLUMNS) <= set(rows[0])
    cfg = sheet.load_config()
    assert cfg and cfg["tab"] == "Growth Stocks"
