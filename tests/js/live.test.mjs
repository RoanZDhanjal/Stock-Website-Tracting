// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const L = require("../../site/js/live.js");

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
const SUM = {
  as_of: "2026-12-22",
  benchmarks: [{ ticker: "SPY", price: 700, change_1d: 0.001, change_ytd: 0.1 }],
  stocks: [{ ticker: "NVDA", price: 100, change_1d: -0.02, change_ytd: 0.5, analyst_upside: 0.21, quant: 4.1, signal: "WAIT" },
    { ticker: "KO", price: 60, change_1d: 0.01, change_ytd: null, analyst_upside: null }],
  extra: [{ ticker: "AAPL", price: 300, change_1d: 0 }, { ticker: "NUVL", price: 105, ended: "2026-11-06" }],
};
const Q = { at: "2026-12-23T14:45-05:00", day: "2026-12-23", open: true, q: { SPY: [707, 700], NVDA: [110, 100], AAPL: [303, 300] } };

test("a newer price replaces the close, and what depends on it follows", () => {
  const s = L.merge(SUM, Q), n = s.stocks[0];
  assert.equal(n.price, 110);
  near(n.change_1d, 0.1);
  near(n.change_ytd, 0.65);            // 1.5 x 1.1 - 1
  near(n.analyst_upside, 0.1);         // 1.21 / 1.1 - 1
  assert.equal(n.close, 100);
  assert.deepEqual([n.quant, n.signal], [4.1, "WAIT"]);      // grades and signals stay
  assert.equal(s.benchmarks[0].price, 707);
  assert.equal(s.extra[0].price, 303);
  assert.deepEqual([s.as_of, s.price_day], ["2026-12-22", "2026-12-23"]);
  assert.equal(SUM.stocks[0].price, 100, "the build's data is left alone");
});

test("a stock without a new price keeps its close and shows no move for the day", () => {
  const s = L.merge(SUM, Q);
  assert.deepEqual([s.stocks[1].price, s.stocks[1].change_1d, s.stocks[1].live], [60, null, undefined]);
  assert.deepEqual(s.extra[1], SUM.extra[1], "a stock that stopped trading is untouched");
});

test("prices as old as the build, or broken ones, are ignored", () => {
  for (const q of [null, {}, { ...Q, day: "2026-12-22" }, { ...Q, day: "2026-12-21" }, { ...Q, at: "later" }, { ...Q, q: null }]) {
    const s = L.merge(SUM, q);
    assert.deepEqual([s.stocks[0].price, s.stocks[0].change_1d, s.price_day, s.price_at], [100, -0.02, "2026-12-22", null]);
  }
});

test("a share split between the build and the new price isn't shown as a crash", () => {
  const n = L.merge(SUM, { ...Q, q: { NVDA: [10.5, 10] } }).stocks[0];
  assert.deepEqual([n.price, n.change_1d], [100, null]);
  const real = L.merge(SUM, { ...Q, q: { NVDA: [30, 100] } }).stocks[0];       // a real 70% fall is
  assert.equal(real.price, 30);
});

test("pages say what time prices are from", () => {
  assert.equal(L.stamp(L.merge(SUM, Q)), "Prices at 2:45 pm New York time on Dec 23, 2026");
  assert.equal(L.stamp(L.merge(SUM, { ...Q, open: false })), "Market close on Dec 23, 2026");
  assert.equal(L.stamp(L.merge(SUM, null)), "Market close on Dec 22, 2026");
  assert.equal(L.basis(L.merge(SUM, Q)), "Grades and signals use the Dec 22 close.");
  assert.equal(L.basis(L.merge(SUM, null)), "");
});

test("a stock page takes its price from the same place", () => {
  const d = { ticker: "NVDA", quote: { price: 100, date: "2026-12-22", change_1d: -0.02, change_1y: 0.4 } };
  const q = L.stock(d, L.merge(SUM, Q)).quote;
  assert.deepEqual([q.price, q.close, q.live_day, q.date, q.change_1y], [110, 100, "2026-12-23", "2026-12-22", 0.4]);
  assert.equal(L.stock(d, L.merge(SUM, null)), d);
  assert.equal(L.stock(d, null), d);
});
