// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const P = createRequire(import.meta.url)("../../site/js/pricechart.js");

test("weeks start on Monday", () => {
  assert.equal(P.weekOf("2026-12-18"), "2026-12-14");   // Friday
  assert.equal(P.weekOf("2026-12-14"), "2026-12-14");   // Monday
  assert.equal(P.weekOf("2026-12-20"), "2026-12-14");   // Sunday belongs to the week before
  assert.equal(P.weekOf("2027-01-01"), "2026-12-28");   // across the new year
});

test("daily candles roll up into weekly candles", () => {
  const h = {
    dates: ["2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-18"],   // Thu, Fri | Mon, Tue, Fri
    open: [10, 11, 20, 21, 22], high: [12, 13, 25, 24, 23], low: [9, 10, 19, 18, 20],
    close: [11, 12, 21, 22, 23], volume: [100, 200, 300, 400, 500],
  };
  const w = P.toWeekly(h, [[1, 2, 3, 4, 5]]);
  assert.deepEqual(w.dates, ["2026-12-10", "2026-12-14"]);   // dated by each week's first trading day
  assert.deepEqual(w.open, [10, 20]);                          // first open of the week
  assert.deepEqual(w.high, [13, 25]);                          // highest high
  assert.deepEqual(w.low, [9, 18]);                            // lowest low
  assert.deepEqual(w.close, [12, 23]);                         // last close
  assert.deepEqual(w.volume, [300, 1200]);                     // total shares traded
  assert.deepEqual(w.extra[0], [2, 5]);                        // averages keep the week's last value
});
