// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

// a tiny in-memory localStorage, installed before prefs.js loads
const mem = new Map();
globalThis.localStorage = {
  get length() { return mem.size; },
  key: (i) => [...mem.keys()][i] ?? null,
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
const P = createRequire(import.meta.url)("../../site/js/prefs.js");

test("risk styles include the right risk levels", () => {
  assert.equal(P.riskFits("High", "steady"), false);
  assert.equal(P.riskFits("Low", "steady"), true);
  assert.equal(P.riskFits("Medium", "balanced"), true);
  assert.equal(P.riskFits("High", "balanced"), false);
  assert.equal(P.riskFits("High", "aggressive"), true);
  assert.equal(P.riskFits("High", ""), true, "no style chosen: everything fits");
  P.setRiskLevel("balanced");
  assert.equal(P.riskLevel(), "balanced");
  P.setRiskLevel("nonsense");
  assert.equal(P.riskLevel(), "");
});

test("saved screens keep only filter fields, newest first, and replace by name", () => {
  assert.equal(P.cleanQuery("risk=Low&evil=<script>&sort=quant&dir=1&q="), "risk=Low&sort=quant&dir=1");
  assert.equal(P.saveScreen("  ", "risk=Low"), false);
  P.saveScreen("Cheap growth", "quant=3.5&risk=any");
  P.saveScreen("Steady", "risk=Low");
  P.saveScreen("cheap growth", "quant=4");
  assert.deepEqual(P.screens().map((x) => [x.name, x.query]), [["cheap growth", "quant=4"], ["Steady", "risk=Low"]]);
  P.deleteScreen("Steady");
  assert.deepEqual(P.screens().map((x) => x.name), ["cheap growth"]);
});

test("since-last-visit keeps the previous data day all day", () => {
  const day1 = P.rollSeen("2026-12-17", [{ ticker: "NVDA", price: 100, signal: "WAIT", quant: 3.0 }], null);
  assert.equal(day1.prev, null);
  const day2 = P.rollSeen("2026-12-18", [{ ticker: "NVDA", price: 110, signal: "BUY / HOLD", quant: 3.3 }], day1);
  const again = P.rollSeen("2026-12-18", [{ ticker: "NVDA", price: 110, signal: "BUY / HOLD", quant: 3.3 }], day2);
  for (const seen of [day2, again]) {
    const c = P.changeOf(seen, { ticker: "NVDA", price: 110, signal: "BUY / HOLD", quant: 3.3 });
    assert.ok(Math.abs(c.price - 0.1) < 1e-9);
    assert.equal(c.signal, "WAIT");
    assert.ok(Math.abs(c.quant - 0.3) < 1e-9);
    assert.equal(seen.prev_as_of, "2026-12-17");
  }
  assert.equal(P.changeOf(day2, { ticker: "MSFT", price: 1 }), null, "a stock added today has nothing to compare");
});

test("backup round trip, and bad files are refused", () => {
  mem.clear();
  localStorage.setItem("stockscope.watchlist", JSON.stringify(["NVDA", "MSFT"]));
  localStorage.setItem("stockscope.paper.v1", JSON.stringify({ active: "a", portfolios: [{ id: "a" }, { id: "b" }] }));
  localStorage.setItem("stockscope.risk", "steady");
  localStorage.setItem("stockscope.nocount", "1");
  localStorage.setItem("someone-else", "keep me");
  const b = P.backup(new Date("2026-12-20T10:00:00Z"));
  assert.equal(b.app, "StockScope");
  assert.ok(!("someone-else" in b.data), "only StockScope's own keys");

  const r = P.readBackup(JSON.stringify(b));
  assert.equal(r.ok, true);
  assert.equal(r.summary, "2 watchlist stocks, 2 paper portfolios, 0 saved screens, risk level Steady");

  P.clearAll();
  assert.equal(localStorage.getItem("stockscope.watchlist"), null);
  assert.equal(localStorage.getItem("stockscope.nocount"), "1", "a page-view opt-out survives");
  assert.equal(localStorage.getItem("someone-else"), "keep me");
  P.restore(r.data);
  assert.equal(localStorage.getItem("stockscope.risk"), "steady");
  assert.deepEqual(JSON.parse(localStorage.getItem("stockscope.watchlist")), ["NVDA", "MSFT"]);

  assert.equal(P.readBackup("not json").ok, false);
  assert.equal(P.readBackup(JSON.stringify({ app: "Other", data: {} })).ok, false);
  assert.equal(P.readBackup(JSON.stringify({ ...b, version: 2 })).ok, false);
  const sneaky = P.readBackup(JSON.stringify({ ...b, data: { "stockscope.risk": "balanced", "other.key": "x", "stockscope.n": 5 } }));
  assert.deepEqual(sneaky.data, { "stockscope.risk": "balanced" }, "foreign keys and non-text values are dropped");
});

test("Daily is the default look; only the older looks are stored", () => {
  assert.equal(P.look(), "daily");
  for (const old of ["classic", "aurora"]) {
    P.setLook(old);
    assert.equal(P.look(), old);
    assert.equal(localStorage.getItem("stockscope.look"), old);
  }
  P.setLook("daily");
  assert.equal(P.look(), "daily");
  assert.equal(localStorage.getItem("stockscope.look"), null);
  localStorage.setItem("stockscope.look", "neon");   // an old preview choice falls back to Daily
  assert.equal(P.look(), "daily");
  localStorage.removeItem("stockscope.look");
});

test("each look offers its own gain and loss colors", () => {
  assert.deepEqual(P.colorChoices("daily").map(([v, n]) => [v, n]), [["standard", "Blue and red"], ["green", "Green and red"], ["cvd", "Blue and orange"]]);
  assert.deepEqual(P.colorChoices("classic").map(([v, n]) => [v, n]), [["standard", "Green and red"], ["cvd", "Blue and orange"]]);
  P.setColorMode("green"); assert.equal(P.colorMode(), "green");
  P.setColorMode("purple"); assert.equal(P.colorMode(), "standard");
  assert.equal(localStorage.getItem("stockscope.colors"), null);
});

test("display settings store only non-default values", () => {
  P.setAccent("pink"); assert.equal(P.accent(), "pink");
  P.setAccent("violet"); assert.equal(localStorage.getItem("stockscope.accent"), null);
  P.setAccent("rainbow"); assert.equal(P.accent(), "violet");
  P.setLevel("pro"); assert.equal(P.level(), "pro"); P.setLevel("standard"); assert.equal(localStorage.getItem("stockscope.level"), null);
  P.setTextSize("larger"); assert.equal(P.textSize(), "larger"); P.setTextSize("huge"); assert.equal(P.textSize(), "normal");
  P.setCalm(true); assert.equal(P.calm(), true); P.setCalm(false); assert.equal(P.calm(), false);
  P.setPrivacy(true); assert.equal(P.privacy(), true); P.setPrivacy(false); assert.equal(localStorage.getItem("stockscope.privacy"), null);
});

test("Home layout keeps every section once, and resets to default when nothing is changed", () => {
  assert.deepEqual(P.homeLayout().order, ["picks", "mine", "today", "map"]);
  P.setHomeLayout(["map", "bogus", "map", "today"], new Set(["mine", "nope"]));
  const h = P.homeLayout();
  assert.deepEqual(h.order, ["map", "today", "picks", "mine"]);
  assert.deepEqual([...h.off], ["mine"]);
  P.setHomeLayout(["picks", "mine", "today", "map"], new Set());
  assert.equal(localStorage.getItem("stockscope.home"), null);
});

test("start page, sectors and alert choices", () => {
  P.setStartPage("market"); assert.equal(P.startPage(), "market");
  P.setStartPage("evil"); assert.equal(P.startPage(), "");
  P.setSectors([3, 0, 3, 9]); assert.deepEqual(P.sectors(), [0, 3]);
  P.setSectors([5, 4]); assert.deepEqual(P.sectors(), [4, 5], "the sixth group (real estate & materials) can be picked");
  P.setSectors([0, 1, 2, 3, 4, 5]); assert.deepEqual(P.sectors(), [], "all six is the same as none");
  P.setAlertOn("move", false); assert.equal(P.alertOn("move"), false); assert.equal(P.alertOn("signal"), true);
  P.setAlertOn("move", true); assert.equal(localStorage.getItem("stockscope.alerts.off"), null);
});

test("Settings restore also takes the paper portfolio page's own backup", () => {
  const r = P.readBackup(JSON.stringify({ active: "a", portfolios: [{ id: "a", name: "X", start_cash: 100, txns: [] }] }));
  assert.equal(r.ok, true);
  assert.equal(r.portfoliosOnly, true);
  assert.deepEqual(Object.keys(r.data), ["stockscope.paper.v1"]);
  assert.equal(P.readBackup(JSON.stringify({ portfolios: [] })).ok, false);
});
