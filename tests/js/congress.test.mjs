// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const C = require("../../site/js/congress.js");

const tr = (o) => ({ m: "A", d: "1", o: "self", t: "NVDA", a: "NVIDIA", k: "stock", x: "buy", dt: "2026-11-02", fd: "2026-11-20", lo: 1001, hi: 15000, ...o });

test("amounts read as the form's ranges", () => {
  assert.equal(C.amt(1001, 15000), "$1K–$15K");
  assert.equal(C.amt(1000001, 5000000), "$1M–$5M");
  assert.equal(C.amt(250001, 500000), "$250K–$500K");
  assert.equal(C.amt(50000001, null), "Over $50M");
  assert.equal(C.amt(15, 15), "$15");
  assert.equal(C.amt(null, null), "—");
});

test("stats add up buys and sells at the middle of each range", () => {
  const s = C.stats([tr({}), tr({ x: "sell", lo: 15001, hi: 50000, fd: "2026-12-01" }), tr({ x: "sell_part", t: "AMD" }), tr({ x: "exchange" })]);
  assert.equal(s.n, 4); assert.equal(s.buys, 1); assert.equal(s.sells, 2);
  assert.equal(s.bought, 8000.5); assert.equal(s.sold, 32500.5 + 8000.5);
  assert.equal(s.stocks, 2); assert.equal(s.last, "2026-12-01");
});

test("net by stock puts the biggest net move first, either way", () => {
  const rows = C.netByStock([
    tr({ t: "NVDA", lo: 1000001, hi: 5000000 }),
    tr({ t: "AMD", x: "sell", lo: 5000001, hi: 25000000 }),
    tr({ t: "AMD", m: "B" }),
    tr({ t: null, a: "Some bond", k: "bond" }),
  ]);
  assert.deepEqual(rows.map((r) => r.t), ["AMD", "NVDA"]);
  assert.equal(rows[0].members, 2); assert.ok(rows[0].net < 0);
  assert.equal(rows[1].net, 3000000.5);
});

test("popular ranks by how many members traded, within the period", () => {
  const ts = [tr({ t: "AAA", m: "A" }), tr({ t: "AAA", m: "B" }), tr({ t: "BBB", m: "A" }), tr({ t: "BBB", m: "A" }), tr({ t: "CCC", m: "C", dt: "2026-01-01" })];
  assert.deepEqual(C.popular(ts, "2026-10-01").map((r) => r.t), ["AAA", "BBB"]);
  assert.deepEqual(C.popular(ts, "2026-10-01", "sell"), []);
});

test("copy score needs three priced buys", () => {
  assert.equal(C.copyScore([tr({ r: 0.1, rs: 0.05 })]), null);
  const c = C.copyScore([tr({ r: 0.1, rs: 0.05 }), tr({ r: -0.2, rs: 0.02 }), tr({ r: 0.4, rs: 0.02, k: "option" }), tr({ x: "sell", r: 1, rs: 0 })]);
  assert.equal(c.n, 3); assert.ok(Math.abs(c.avg - 0.1) < 1e-12); assert.ok(Math.abs(c.spy - 0.03) < 1e-12); assert.equal(c.beat, 2);
});

test("filter by member, chamber, party, side, stocks and search", () => {
  const d = {
    members: [{ id: "A", name: "Nancy Pelosi", chamber: "house", party: "D" }, { id: "B", name: "Tommy Tuberville", chamber: "senate", party: "R" }],
    trades: [tr({ m: "A" }), tr({ m: "B", x: "sell", t: "AAPL" }), tr({ m: "B", t: null, k: "bond", a: "Ohio bond" })],
  };
  assert.equal(C.filter(d, { m: "A" }).length, 1);
  assert.equal(C.filter(d, { chamber: "senate" }).length, 2);
  assert.equal(C.filter(d, { party: "D" }).length, 1);
  assert.equal(C.filter(d, { side: "sell" }).length, 1);
  assert.equal(C.filter(d, { stocks: true }).length, 2);
  assert.equal(C.filter(d, { q: "pelosi" }).length, 1);
  assert.equal(C.filter(d, { q: "aapl" }).length, 1);
  assert.equal(C.filter(d, { q: "ohio" }).length, 1);
  assert.equal(C.filter(d, { t: "NVDA" }).length, 1);
});

test("seats", () => {
  assert.equal(C.seat({ chamber: "house", party: "D", state: "CA", district: 11 }), "D, CA-11");
  assert.equal(C.seat({ chamber: "house", party: "R", state: "AK", district: 0 }), "R, AK-at large");
  assert.equal(C.seat({ chamber: "senate", party: "R", state: "AL" }), "R, AL senator");
  assert.equal(C.seat({ chamber: "senate", party: "?", state: "" }), " senator");
  assert.equal(C.daysBefore("2026-12-21", 90), "2026-09-22");
});

test("a trade without a readable date says so instead of showing a wrong one", () => {
  assert.deepEqual(C.when({ dt: "2026-10-02" }), { text: "Oct 2, 2026", known: true });
  assert.equal(C.when({ dt: null, wd: "2028-02-23" }).text, "Form says Feb 23, 2028");
  assert.equal(C.when({ dt: null, ocr: true }).text, "Date not readable");
  assert.equal(C.when({ dt: null }).text, "No date given");
});

test("reports say what couldn't be read or was replaced", () => {
  assert.equal(C.filingNote({ status: "read", n: 1 }), "1 trade");
  assert.equal(C.filingNote({ status: "read", n: 1276, gaps: { pages: 1, rows: 12 } }), "1,276 trades, 1 page and 12 lines not readable");
  assert.equal(C.filingNote({ status: "read", n: 0, by: "x" }), "replaced by a corrected report");
  assert.match(C.filingNote({ status: "paper", n: 0 }), /paper/);
});
