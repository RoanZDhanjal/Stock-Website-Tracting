// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const F = require("../../site/js/format.js");
const S = require("../../site/js/search.js");
const G = require("../../site/js/glossary.js");

test("dates read like people write them", () => {
  assert.equal(F.date("2026-12-18"), "Dec 18, 2026");
  assert.equal(F.date("2026-12-18 19:40 UTC"), "Dec 18, 2026");
  assert.equal(F.date("2027-02-24", true), "Feb 24");
  assert.equal(F.date(null), "—");
  assert.equal(F.date("Nov-Dec 2026"), "Nov-Dec 2026");      // free text is left alone
  assert.equal(F.date("<b>"), "&lt;b&gt;");                   // and escaped
});

const STOCKS = [
  { ticker: "NVDA", company: "NVIDIA", category: "AI chips & hardware", sector: "Semiconductors", market_cap: 3e12 },
  { ticker: "AMD", company: "Advanced Micro Devices", category: "AI chips & hardware", sector: "Semiconductors", market_cap: 3e11 },
  { ticker: "MU", company: "Micron Technology", category: "AI chips & hardware", sector: "Memory", market_cap: 1e11 },
  { ticker: "MSFT", company: "Microsoft", category: "Big tech & software", sector: "Software", market_cap: 3.5e12 },
  { ticker: "NFLX", company: "Netflix", category: "Consumer", sector: "Streaming", market_cap: 4e11 },
];
const tickers = (q) => S.rank(STOCKS, q).map((r) => r.ticker);

test("search: exact ticker first, then ticker prefix, then names", () => {
  assert.equal(tickers("mu")[0], "MU");
  assert.deepEqual(tickers("n").slice(0, 2), ["NVDA", "NFLX"]);
  assert.deepEqual(tickers("micro"), ["MSFT", "AMD", "MU"]);      // word matches, bigger company first
  assert.deepEqual(tickers("streaming"), ["NFLX"]);
  assert.deepEqual(tickers("zzzz"), []);
  assert.deepEqual(tickers("  "), []);
});

test("search forgives one typo in a name", () => {
  assert.equal(tickers("nvidea")[0], "NVDA");
  assert.equal(tickers("netflx")[0], "NFLX");
  assert.equal(tickers("micorsoft")[0], "MSFT");
  assert.ok(S.nearly("abcd", "abdc") && S.nearly("abc", "abcd") && !S.nearly("abc", "xyz"));
});

test("every explained term used on the site is in the glossary", () => {
  const src = ["app.js", "alerts.js", "compare.js", "portfolio.js"].map((f) => readFileSync(new URL(`../../site/js/${f}`, import.meta.url), "utf8")).join("\n");
  const used = [...src.matchAll(/F\.(?:term|tip)\("([a-z0-9]+)"/g), ...src.matchAll(/\btip: "([a-z0-9]+)"/g)].map((m) => m[1]);
  assert.ok(used.length > 20);
  for (const k of used) assert.ok(G.G[k], `missing glossary entry: ${k}`);
  for (const k of ["value", "growth", "profitability", "momentum", "revisions", "safety"]) assert.ok(G.G[k], k);   // factor rows use F.term(k, ...)
  assert.match(G.tip("rsi"), /aria-label="What is RSI/);
  assert.equal(G.term("nope", "text"), "text");
});

test("the app manifest points at icons that exist", () => {
  const m = JSON.parse(readFileSync(new URL("../../site/manifest.webmanifest", import.meta.url), "utf8"));
  assert.equal(m.display, "standalone");
  for (const i of m.icons) readFileSync(new URL(`../../site/${i.src}`, import.meta.url));
  assert.ok(m.icons.some((i) => i.sizes === "512x512") && m.icons.some((i) => i.sizes === "192x192"));
});

test("search knows nicknames and dotted tickers, and lists researched stocks before price-only ones", () => {
  const list = [{ ticker: "GOOGL", company: "Alphabet", market_cap: 4e12 }, { ticker: "KO", company: "Coca-Cola" }, { ticker: "BRK-B", company: "Berkshire Hathaway" },
    { ticker: "AAPL", company: "Apple", extra: true }, { ticker: "APP", company: "AppLovin" }];
  const first = (q) => (S.rank(list, q)[0] || {}).ticker;
  assert.equal(first("google"), "GOOGL");
  assert.equal(first("coke"), "KO");
  assert.equal(first("BRK.B"), "BRK-B");
  assert.equal(first("brkb"), "BRK-B");
  assert.equal(first("apple"), "AAPL");
  assert.equal(first("appl"), "APP");      // both fit: the researched one comes first
  assert.equal(S.rank(list, "zzzz").length, 0);
});

test("a market day is only called today on that day in New York", () => {
  const evening = new Date("2026-12-24T02:00:00Z");         // still the 23rd in New York
  assert.equal(F.nyDay(evening), "2026-12-23");
  assert.equal(F.dayName("2026-12-23", evening), "today");
  assert.equal(F.onDay("2026-12-22", evening), "on Dec 22");
  assert.equal(F.dayName("2026-12-22", evening), "Dec 22");
});
