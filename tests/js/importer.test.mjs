// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const I = createRequire(import.meta.url)("../../site/js/importer.js");

test("parses CSV with quotes, CRLF and a BOM", () => {
  const rows = I.parseDelimited('\uFEFFticker,note\r\nNVDA,"chips, ""AI"""\r\n\r\nAMD,x\r\n');
  assert.deepEqual(rows, [["ticker", "note"], ["NVDA", 'chips, "AI"'], ["AMD", "x"]]);
});

test("cells pasted from a spreadsheet are tab separated", () => {
  assert.deepEqual(I.parseDelimited("Symbol\tQuantity\nAAPL\t1,000\n"), [["Symbol", "Quantity"], ["AAPL", "1,000"]]);
});

test("numbers, percents and accounting negatives", () => {
  assert.deepEqual(I.parseNumber("$1,234.50"), { value: 1234.5, pct: false });
  assert.deepEqual(I.parseNumber("(12)"), { value: -12, pct: false });
  assert.deepEqual(I.parseNumber("15%"), { value: 0.15, pct: true });
  assert.equal(I.parseNumber(""), null);
  assert.equal(I.parseNumber("n/a"), null);
});

test("dates in the formats spreadsheets export", () => {
  assert.equal(I.parseDate("2025-01-06"), "2025-01-06");
  assert.equal(I.parseDate("1/6/2025"), "2025-01-06");
  assert.equal(I.parseDate("01/06/25"), "2025-01-06");
  assert.equal(I.parseDate("Jan 6, 2025"), "2025-01-06");
  assert.equal(I.parseDate("Mon, Jan 6, 2025"), "2025-01-06");
  assert.equal(I.parseDate("6-Jan-2025"), "2025-01-06");
  assert.equal(I.parseDate("45663"), "2025-01-06");          // spreadsheet serial
  assert.equal(I.parseDate("2025-02-30"), null);
  assert.equal(I.parseDate("someday"), null);
});

test("tickers and actions", () => {
  assert.equal(I.normTicker("$nvda"), "NVDA");
  assert.equal(I.normTicker("BRK.B"), "BRK-B");
  assert.equal(I.normTicker("NASDAQ:AAPL"), "AAPL");
  assert.equal(I.normTicker("Apple Inc"), null);
  assert.equal(I.parseSide("YOU BOUGHT NVIDIA CORP"), "buy");
  assert.equal(I.parseSide("Sell"), "sell");
  assert.equal(I.parseSide(""), undefined);
  assert.equal(I.parseSide("DIVIDEND RECEIVED"), null);
});

test("reads a trade list with a title row, skipping and explaining bad rows", () => {
  const csv = [
    "My trades,,,,",
    "Date,Symbol,Action,Qty,Price ($),Stop Loss,Notes",
    "1/6/2025,NVDA,Buy,10,$140.00,15%,AI",
    "2/1/2025,AAPL,Dividend,,,,",
    "3/1/2025,Apple Inc,Buy,2,,,",
    "4/1/2025,MSFT,Sell,-3,,,",
    "Total,,,,,,",
  ].join("\n");
  const r = I.readRows(csv);
  assert.equal(r.headerLine, 2);
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.rows[0], { line: 3, ticker: "NVDA", side: "buy", date: "2025-01-06", shares: 10, amount: null, price: 140,
    stop: { value: 0.15, pct: true }, target: null, note: "AI" });
  assert.equal(r.rows[1].side, "sell");
  assert.equal(r.rows[1].shares, 3);
  assert.deepEqual(r.issues.map((x) => x.line), [4, 5]);
});

test("holdings snapshot without dates or actions", () => {
  const r = I.readRows("Ticker,Shares,Avg Cost\nVOO,12.5,480\nNVDA,4,120\n");
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0].side, "buy");
  assert.equal(r.rows[0].date, null);
  assert.equal(r.rows[0].price, 480);
});

test("helpful errors for the wrong kind of input", () => {
  assert.match(I.readRows("PK\u0003\u0004binary").error, /xlsx/);
  assert.match(I.readRows("<!DOCTYPE html><html>").error, /web page/);
  assert.match(I.readRows("Name,Value\nApple,3\n").error, /Ticker/);
});

test("Google Sheets links become CSV export URLs", () => {
  const [a, b] = I.sheetCsvUrls("https://docs.google.com/spreadsheets/d/AbC_123-x/edit#gid=42");
  assert.equal(a, "https://docs.google.com/spreadsheets/d/AbC_123-x/gviz/tq?tqx=out:csv&gid=42");
  assert.equal(b, "https://docs.google.com/spreadsheets/d/AbC_123-x/export?format=csv&gid=42");
  assert.match(I.sheetCsvUrls("https://docs.google.com/spreadsheets/d/AbC/edit?usp=sharing", "My Trades")[0], /sheet=My%20Trades$/);
  assert.equal(I.sheetCsvUrls("https://docs.google.com/spreadsheets/d/e/2PACX-1v/pubhtml?gid=7")[0],
    "https://docs.google.com/spreadsheets/d/e/2PACX-1v/pub?output=csv&single=true&gid=7");
  assert.throws(() => I.sheetCsvUrls("http://example.com/x.csv"), /https/);
  assert.throws(() => I.sheetCsvUrls("https://docs.google.com/document/d/abc/edit"), /isn't a spreadsheet/);
});

test("fetchSheet falls back and explains private sheets", async () => {
  const calls = [];
  const fake = async (u) => { calls.push(u); return u.includes("gviz") ? { ok: true, text: async () => "<!DOCTYPE html>sign in" } : { ok: true, text: async () => "ticker,shares\nNVDA,1\n" }; };
  assert.equal(await I.fetchSheet("https://docs.google.com/spreadsheets/d/X/edit", "", fake), "ticker,shares\nNVDA,1\n");
  assert.equal(calls.length, 2);
  const denied = async () => ({ ok: false, status: 401, text: async () => "" });
  await assert.rejects(I.fetchSheet("https://docs.google.com/spreadsheets/d/X/edit", "", denied), /Anyone with the link/);
});

test("export round-trips through the importer", () => {
  const txns = [{ date: "2025-01-06", seq: 0, ticker: "NVDA", side: "buy", shares: 10, price: 140, stop: 119, target: null, note: 'a, "b"' }];
  const r = I.readRows(I.toCSV(txns));
  assert.equal(r.rows[0].ticker, "NVDA");
  assert.equal(r.rows[0].price, 140);
  assert.equal(r.rows[0].stop.value, 119);
  assert.equal(r.rows[0].note, 'a, "b"');
  assert.equal(I.readRows(I.TEMPLATE).rows.length, 5);
});

test("a Type column of ETF / Stock isn't read as buy / sell", () => {
  const r = I.readRows("Symbol,Type,Quantity\nSPY,ETF,10\nMSFT,Stock,3\n");
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.rows.map((x) => x.side), ["buy", "buy"]);
  const t = I.readRows("Symbol,Type,Quantity\nSPY,Buy,10\nSPY,Sell,4\n");
  assert.deepEqual(t.rows.map((x) => x.side), ["buy", "sell"]);
});

test("brokerage positions export: cost basis columns, cash sweep left out", () => {
  const text = [
    "Account Number,Account Name,Symbol,Description,Quantity,Last Price,Current Value,Cost Basis Total,Average Cost Basis,Type",
    "X1,Individual,SPAXX**,HELD IN MONEY MARKET,,,$1200.00,,,Cash",
    'X1,Individual,AAPL,APPLE INC,10,$337.76,"$3,377.60","$1,877.60",$187.76,Cash',
  ].join("\n");
  const r = I.readRows(text);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].ticker, "AAPL");
  assert.equal(r.rows[0].price, 187.76);
  assert.equal(r.rows[0].amount, 1877.6);
  assert.match(r.issues[0].reason, /money-market/);
});
