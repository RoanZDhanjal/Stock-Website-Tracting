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
  assert.equal(G.groupOf("Utilities"), 2);
  assert.equal(G.GROUPS[G.groupOf("Metals & materials")][0], "Real estate & materials");
  assert.equal(G.GROUPS[G.groupOf("Something new")][0], "Consumer & financials");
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

test("squarify fills the rectangle exactly, with no overlaps", () => {
  const items = [6, 6, 4, 3, 2, 2, 1].map((value, i) => ({ value, i }));
  const rects = G.squarify(items, { x: 0, y: 0, w: 600, h: 400 });
  assert.equal(rects.length, items.length);
  const area = rects.reduce((a, r) => a + r.w * r.h, 0);
  assert.ok(Math.abs(area - 600 * 400) < 1e-6, "areas add up to the box");
  for (const r of rects) {
    assert.ok(r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= 600 + 1e-9 && r.y + r.h <= 400 + 1e-9, "inside the box");
    assert.ok(Math.abs((r.w * r.h) / (600 * 400) - r.item.value / 24) < 1e-9, "area matches value");
  }
  for (let a = 0; a < rects.length; a++) for (let b = a + 1; b < rects.length; b++) {
    const p = rects[a], q = rects[b];
    const overlap = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) > 1e-6 && Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) > 1e-6;
    assert.ok(!overlap, `tiles ${a} and ${b} overlap`);
  }
  assert.deepEqual(G.squarify([], { x: 0, y: 0, w: 10, h: 10 }), []);
});

test("map corners split at risk 6 and quant 3.5", () => {
  assert.equal(G.corner({ quant: 3.6, risk_score: 4 }), 0);
  assert.equal(G.corner({ quant: 3.5, risk_score: 6.5 }), 1);
  assert.equal(G.corner({ quant: 2.9, risk_score: 6 }), 2);
  assert.equal(G.corner({ quant: 2, risk_score: 9 }), 3);
});

test("heat colors run from the neutral middle to each pole, with readable text", () => {
  const neg = "#E0435F", mid = "#2A2346", pos = "#14A396";
  assert.equal(G.heatColor(0, neg, mid, pos).fill, "rgb(42,35,70)");
  assert.equal(G.heatColor(1, neg, mid, pos).fill, "rgb(20,163,150)");
  assert.equal(G.heatColor(-5, neg, mid, pos).fill, "rgb(224,67,95)", "clamped past the pole");
  assert.equal(G.heatColor(0, neg, mid, pos).text, "#fff", "white on the dark middle");
});

test("every sector group has a saved-settings slot", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../../site/js/prefs.js", import.meta.url), "utf8");
  assert.equal(Number(/N_SECTORS = (\d+)/.exec(src)[1]), G.GROUPS.length);
});
