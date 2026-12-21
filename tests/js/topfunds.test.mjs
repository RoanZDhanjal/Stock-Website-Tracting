// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const T = createRequire(import.meta.url)("../../site/js/topfunds.js");

test("drivers split a fund's growth by holding and add back up to it", () => {
  const fund = { holdings: [
    { ticker: "A", weight: 0.2, growth: 0.5 },
    { ticker: "B", weight: 0.1, growth: -0.2 },
    { ticker: "C", weight: 0.1, growth: null },
    { ticker: "D", weight: 0.1, growth: 0.1 },
  ] };
  const d = T.drivers(fund);
  assert.deepEqual(d.map((x) => x.ticker), ["A", "D", "B"]);          // biggest push first, drags last, no forecast left out
  const total = d.reduce((s, x) => s + x.pts, 0);
  assert.ok(Math.abs(total - (0.2 * 0.5 + 0.1 * -0.2 + 0.1 * 0.1) / 0.4) < 1e-12);
  assert.deepEqual(T.drivers({ holdings: [] }), []);
});

test("pts and weekLabel", () => {
  assert.equal(T.pts(0.184), "+18.4 pts");
  assert.equal(T.pts(-0.05), "−5.0 pts");
  assert.equal(T.weekLabel("2026-12-21"), "Dec 21 to 27, 2026");
  assert.equal(T.weekLabel("2026-12-28"), "Dec 28 to Jan 3, 2027");
});

test("label gives foreign holdings a readable name", () => {
  assert.equal(T.label({ ticker: "NVDA", name: "NVIDIA Corp" }), "NVDA");
  assert.equal(T.label({ ticker: "BRK-B", name: "Berkshire" }), "BRK-B");
  assert.equal(T.label({ ticker: "005930.KQ", name: "Samsung Electronics Co Ltd" }), "Samsung Electronics");
  assert.equal(T.label({ ticker: "2330.TW", name: "Taiwan Semiconductor Manufacturing Co Ltd" }), "Taiwan Semiconductor");
  assert.equal(T.label({ ticker: "KAP", name: "National Atomic Co Kazatomprom JSC GDR - Regulation S" }), "KAP");
  assert.equal(T.label({ ticker: "CCO.TO", name: "Cameco Corp" }), "Cameco");
});
