// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const V = createRequire(import.meta.url)("../../site/js/verdict.js");

test("strengths and weaknesses, strongest first", () => {
  const v = V.summarize({ grades: { value: "B+", growth: "A-", profitability: "A", momentum: "D-", safety: "B-" } });
  assert.equal(v.headline, "Strong profits and fast growth, but the price has lagged.");
  assert.deepEqual(v.strengths, ["profitability", "growth"]);
  assert.deepEqual(v.weaknesses, ["momentum"]);
});

test("at most three strengths and two weaknesses", () => {
  const v = V.summarize({ grades: { value: "A", growth: "A+", profitability: "A-", momentum: "A-", revisions: "F", safety: "D" } });
  assert.equal(v.strengths.length, 3);
  assert.equal(v.headline, "Fast growth, a low price for what it earns and strong profits, but analysts are cutting their forecasts and the shares swing more than its peers'.");
});

test("only strengths, only weaknesses, neither, no data", () => {
  assert.equal(V.summarize({ grades: { growth: "A", value: "C" } }).headline, "Fast growth, with no weak grades.");
  assert.equal(V.summarize({ grades: { value: "D", growth: "C" } }).headline, "No standout strengths, and it's expensive.");
  assert.equal(V.summarize({ grades: { value: "B", growth: "C-" } }).headline, "Middle of the pack: no grade stands out either way.");
  assert.equal(V.summarize({ grades: { value: null } }).headline, "Not enough data yet to grade this stock.");
});

test("risk, trend and signal sentence", () => {
  const v = V.summarize({ grades: {}, risk_level: "High", risk_score: 6.62, trend: "DOWN", signal: "AVOID / REDUCE" });
  assert.equal(v.detail, "High risk (6.6 of 10), and the price is in a downtrend (timing signal: Avoid).");
  assert.equal(V.summarize({ grades: {}, trend: "UP" }).detail, "The price is in an uptrend.");
  assert.equal(V.summarize({ grades: {} }).detail, "");
});

test("mentions earnings only when they're within two weeks", () => {
  const base = { grades: {}, risk_level: "Low", as_of: "2026-12-18" };
  assert.match(V.summarize({ ...base, next_earnings: "2026-12-29" }).detail, /Earnings report on Dec 29: prices often jump either way\.$/);
  assert.match(V.summarize({ ...base, next_earnings: "2026-12-19" }).detail, /Earnings report tomorrow/);
  assert.doesNotMatch(V.summarize({ ...base, next_earnings: "2027-02-24" }).detail, /Earnings/);
  assert.doesNotMatch(V.summarize({ ...base, next_earnings: "2026-12-01" }).detail, /Earnings/);
});

test("reads a stock page's data file", () => {
  const v = V.fromStock({ grades: { factors: { growth: { grade: "A" }, value: { grade: "F" } } }, risk: { level: "Medium", score: 4 },
    signals: { trend: "MIXED", action: "WAIT" }, quote: { date: "2026-12-18" }, next_earnings: null });
  assert.equal(v.headline, "Fast growth, but it's expensive.");
  assert.equal(v.detail, "Medium risk (4.0 of 10), and the price trend is mixed (timing signal: Wait).");
});

test("a company without profits is cheap for its sales, not for what it earns", () => {
  assert.equal(V.summarize({ grades: { value: "A" }, makes_profit: false }).headline, "A low price for its sales, with no weak grades.");
  assert.equal(V.fromStock({ grades: { factors: { value: { grade: "A" } } }, fundamentals: { forward_pe: -34.3 } }).headline, "A low price for its sales, with no weak grades.");
  assert.equal(V.fromStock({ grades: { factors: { value: { grade: "A" } } }, fundamentals: { forward_pe: 7 } }).headline, "A low price for what it earns, with no weak grades.");
});
