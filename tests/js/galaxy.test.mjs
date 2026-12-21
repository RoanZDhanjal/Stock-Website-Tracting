// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const G = createRequire(import.meta.url)("../../site/js/galaxy.js");

const stocks = [
  { ticker: "AAA", category: "AI chips & hardware", risk_score: 2.4, quant: 4.4, revenue_growth: 0.5, market_cap: 1e12 },
  { ticker: "BBB", category: "Healthcare", risk_score: 8.6, quant: 1.7, revenue_growth: -0.6, market_cap: 1e9 },
  { ticker: "CCC", category: "Midstream & LNG", risk_score: 5, quant: 3, revenue_growth: 2.5, market_cap: 3e10 },
  { ticker: "DDD", category: "Something new", risk_score: 5, quant: 3, market_cap: 0 },
  { ticker: "EEE", category: "Healthcare", risk_score: null, quant: 3 },
];

test("every category maps to a group, unknown ones to the last", () => {
  assert.equal(G.groupOf("AI cloud & data centers"), 0);
  assert.equal(G.groupOf("Oilfield services"), 1);
  assert.equal(G.groupOf("Nuclear & power producers"), 2);
  assert.equal(G.groupOf("Healthcare"), 3);
  assert.equal(G.groupOf("Something new"), G.GROUPS.length - 1);
});

test("layout fits the axes to the data and keeps every point inside the box", () => {
  const { pts, skipped, range } = G.layout(stocks);
  assert.deepEqual(skipped, ["EEE"]);
  assert.equal(pts.length, 4);
  assert.deepEqual(range.r, [2, 9]);
  assert.deepEqual(range.q, [1.5, 4.5]);
  for (const p of pts) {
    assert.ok(Math.abs(p.x) <= 5 && Math.abs(p.y) <= 4 && Math.abs(p.z) <= 4, p.r.ticker);
    assert.ok(p.size >= 0.1 && p.size <= 0.34, p.r.ticker);
  }
  const by = Object.fromEntries(pts.map((p) => [p.r.ticker, p]));
  assert.ok(by.AAA.x < by.BBB.x, "lower risk sits further left");
  assert.ok(by.AAA.y > by.BBB.y, "higher quant sits higher");
  assert.ok(by.AAA.size > by.BBB.size, "bigger company, bigger sphere");
  assert.equal(by.CCC.clipped, true, "growth above the scale is flagged");
  assert.equal(by.CCC.z, 4);
  assert.equal(by.BBB.clipped, true, "growth below the scale is flagged");
  assert.equal(by.DDD.noGrowth, true);
  assert.equal(by.DDD.size, 0.12, "no market cap: default size");
});
