// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const S = require("../../site/js/story.js");

const CATS = ["AI chips & hardware", "Oil & gas producers", "Healthcare", "Utilities", "Nuclear & power producers"];
/** 30 made-up stocks, six in each of five industries. day(cat, k) and year(cat, k) give each one's moves. */
function sum(day, year = () => 0.1, extra = {}) {
  const stocks = CATS.flatMap((category, c) => Array.from({ length: 6 }, (_, k) => ({
    ticker: `T${c}${k}`, company: `Company ${c}${k}`, category, market_cap: 1e9 * (c * 6 + k + 1), change_1d: day(category, k), change_ytd: year(category, k), change_1y: year(category, k) })));
  return { as_of: "2026-12-28", price_day: "2026-12-28", price_at: null, stocks, benchmarks: [{ ticker: "SPY", change_1d: -0.002 }], alerts: [], ...extra };
}
const spy = (v) => ({ benchmarks: [{ ticker: "SPY", change_1d: v }] });
const quiet = (cat, k) => (k % 2 ? 0.002 : -0.002);

test("the typical stock is the middle one, and tiny groups are left out", () => {
  assert.equal(S.median([5, 1, 3]), 3);
  assert.equal(S.median([1, 2, 3, 10]), 2.5);
  assert.equal(S.median([]), null);
  const rows = S.industries([{ category: "A", x: 1 }, { category: "A", x: 9 }, { category: "A", x: 2 }, { category: "A", x: null }, { category: "B", x: 5 }], "x");
  assert.deepEqual(rows, [{ name: "A", n: 3, move: 2 }]);
});

test("a big market day leads, with the industry that moved most", () => {
  const s = sum((c) => (c === "AI chips & hardware" ? -0.05 : -0.01), undefined, spy(-0.021)), l = S.lead(s);
  assert.equal(l.title, "Stocks dropped, led by chips");
  assert.match(l.text, /^The S&P 500 dropped 2\.1% (today|on Dec 28), and none of our 30 stocks rose\. The typical chip stock lost 5\.0%\.$/);
  assert.deepEqual([l.kind, l.range, l.focus], ["market", "day", ["AI chips & hardware"]]);
  assert.equal(S.lead({ ...s, price_at: "2026-12-28T11:00-05:00" }).title, "Stocks are down sharply, led by chips");
});

test("then a day when almost everything went the same way", () => {
  assert.equal(S.lead(sum((c) => (c === "Utilities" ? 0.012 : 0.004), undefined, spy(0.008))).title, "All 30 of our stocks rose, led by utilities");
});

test("then an industry that stands out", () => {
  const l = S.lead(sum((c, k) => (c === "Oil & gas producers" ? 0.031 : c === "AI chips & hardware" ? -0.014 : quiet(c, k))));
  assert.equal(l.title, "Oil stocks rose 3.1% while chip stocks fell 1.4%");
  assert.deepEqual(l.focus, ["Oil & gas producers", "AI chips & hardware"]);
  assert.equal(S.lead(sum((c, k) => (c === "Oil & gas producers" ? 0.031 : quiet(c, k)))).title, "Oil stocks rose 3.1%");
});

test("then one stock with a very big move", () => {
  assert.equal(S.lead(sum((c, k) => (c === "Healthcare" && k === 0 ? -0.18 : quiet(c, k)))).title, "Company 20 dropped 18%, the biggest move on our list");
});

test("a quiet day tells the story of the year, in turn", () => {
  const year = (c) => ({ "AI chips & hardware": 0.79, "Oil & gas producers": 0.41, Healthcare: 0.2, Utilities: -0.1, "Nuclear & power producers": -0.26 })[c];
  const titles = ["2026-12-28", "2026-12-29", "2026-12-30"].map((d) => S.lead(sum(quiet, year, { price_day: d })).title);
  assert.deepEqual(new Set(titles), new Set([
    "Chips and oil had the year. Nuclear and utilities didn’t.",
    "The typical chip stock is up 79% this year. The typical nuclear stock is down 26%.",
    "18 of our 30 stocks are up this year, led by chips"]));
  const jan = S.lead(sum(quiet, year, { price_day: "2027-01-05" }));      // early in a year, "this year" would say nothing
  assert.match(jan.title, /past year/);
  assert.equal(S.longView("2027-01-05").key, "change_1y");
  assert.equal(S.longView("2027-03-01").key, "change_ytd");
});

test("nothing is claimed that the numbers don't show", () => {
  const up = S.lead(sum(quiet, (c) => 0.05 + CATS.indexOf(c) / 10));       // every industry is up on the year
  assert.doesNotMatch(up.title, /didn|fell|down/);
  const l = S.lead(sum(quiet, undefined, { stocks: [], benchmarks: [] }));
  assert.equal(l.title, "Stocks, graded and explained");
});

test("what changed: a forecast, a signal and new highs, from the latest day only", () => {
  const est = (ticker, change, to, from, type = "estimate_up") => ({ date: "2026-12-28", type, ticker, company: ticker, change, detail: `The average analyst EPS estimate for next fiscal year ${change > 0 ? "rose" : "fell"} to $${to} from $${from} over the past week.` });
  const alerts = [est("T00", 1.92, "0.15", "0.05"), est("T01", 1.11, "12.54", "5.93"), est("T02", -0.16, "13.67", "16.19", "estimate"),
    { date: "2026-12-28", type: "signal", ticker: "T03", company: "Small", old: "WAIT", new: "BUY / HOLD" },
    { date: "2026-12-28", type: "signal", ticker: "T43", company: "Big", old: "WAIT - BREAKING DOWN", new: "AVOID / REDUCE" },
    { date: "2026-12-28", type: "cross", ticker: "T43", title: "Death cross", detail: "The 50-day average fell below the 200-day average." },
    { date: "2026-12-28", type: "high", ticker: "T10", company: "Arista", detail: "Closed at $234.69." }, { date: "2026-12-28", type: "high", ticker: "T11", company: "Talen", detail: "Closed at $1,444.70." },
    { date: "2026-12-24", type: "high", ticker: "T12", company: "Old news", detail: "Closed at $1." }];
  const c = S.changes(sum(quiet, undefined, { alerts }));
  assert.equal(c.day, "2026-12-28");
  assert.deepEqual(c.items.map((i) => i.title), [
    "The profit forecast for T01 more than doubled in a week",         // not T00: a jump from 5 cents says little
    "Big’s timing signal is now “Avoid / reduce”",                    // the bigger company's
    "Talen and Arista closed at their highest prices in a year"]);
  assert.match(c.items[1].text, /^It was “Wait, breaking down”\. The 50-day average fell/);
  assert.equal(c.items[2].text, "They ended the day at $1,444.70 and $234.69.");
  assert.deepEqual(S.changes(sum(quiet)).items, []);
});
