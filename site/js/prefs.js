/* Personal settings, stored only in this browser (localStorage): the visitor's risk level, up/down colors,
   saved screener views, a snapshot of their watchlist for "since your last visit", and backup / restore of
   everything StockScope keeps here. No accounts and nothing sent anywhere. */
(function () {
  const P = "stockscope.";
  const KEYS = { risk: P + "risk", colors: P + "colors", screens: P + "screens", seen: P + "seen", look: P + "look" };
  const store = typeof localStorage !== "undefined" ? localStorage : null;
  const get = (k) => { try { return store ? store.getItem(k) : null; } catch { return null; } };
  const set = (k, v) => { try { v === null || v === undefined ? store.removeItem(k) : store.setItem(k, v); } catch { /* storage full or blocked */ } };
  const json = (k, dflt) => { try { const v = JSON.parse(get(k)); return v ?? dflt; } catch { return dflt; } };

  // ---------- risk level ----------
  /** The three styles a visitor can pick, and which of the site's risk levels each one includes. */
  const RISK = {
    steady: { name: "Steady", levels: ["Low"], filter: "Low", blurb: "Low-risk stocks only: smaller swings, steadier companies." },
    balanced: { name: "Balanced", levels: ["Low", "Medium"], filter: "Low+Medium", blurb: "Low and medium risk: some swings for more growth." },
    aggressive: { name: "Aggressive", levels: ["Low", "Medium", "High"], filter: "", blurb: "Every stock, including big swingers that can fall 50% or more." },
  };
  const riskLevel = () => (RISK[get(KEYS.risk)] ? get(KEYS.risk) : "");
  const setRiskLevel = (k) => set(KEYS.risk, RISK[k] ? k : null);
  /** Does a stock's risk level ("Low" / "Medium" / "High") fit the chosen style? With no style chosen, everything fits. */
  const riskFits = (stockLevel, style = riskLevel()) => !RISK[style] || RISK[style].levels.includes(stockLevel);

  // ---------- up / down colors ----------
  const colorMode = () => (get(KEYS.colors) === "cvd" ? "cvd" : "standard");
  function applyColors(mode = colorMode()) {
    if (typeof document === "undefined") return;
    if (mode === "cvd") document.documentElement.dataset.colors = "cvd";
    else delete document.documentElement.dataset.colors;
  }
  const setColorMode = (m) => { set(KEYS.colors, m === "cvd" ? "cvd" : null); applyColors(); };

  // ---------- look (preview of three color directions) ----------
  const LOOKS = {
    classic: { name: "Classic", note: "Today's look: white and blue, or dark gray with the dark-mode button.", bar: "" },
    neon: { name: "Neon Terminal", note: "A trading screen after dark: near-black, lime, mint and hot pink.", bar: "#0A0B10" },
    aurora: { name: "Aurora", note: "Deep indigo with a violet-to-cyan glow behind glass panels.", bar: "#0B0820" },
    clean: { name: "Clean Future", note: "Bright and airy: lavender accent, bigger type, softer shapes.", bar: "#F5F7FB" },
  };
  const look = () => (LOOKS[get(KEYS.look)] ? get(KEYS.look) : "classic");
  function applyLook(l = look()) {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (l === "classic") delete root.dataset.look; else root.dataset.look = l;
    const bar = LOOKS[l] && LOOKS[l].bar;
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      if (bar) { m.dataset.was = m.dataset.was || m.content; m.content = bar; }
      else if (m.dataset.was) { m.content = m.dataset.was; delete m.dataset.was; }
    });
  }
  const setLook = (l) => { set(KEYS.look, LOOKS[l] && l !== "classic" ? l : null); applyLook(); };

  // ---------- saved screener views ----------
  const SCREEN_FIELDS = ["q", "cat", "sector", "size", "risk", "signal", "trend", "quant", "watch", "sort", "dir"];
  const screens = () => json(KEYS.screens, []).filter((x) => x && typeof x.name === "string" && typeof x.query === "string");
  /** Keep only the filter fields in a query string, so a saved view never carries anything else. */
  function cleanQuery(query) {
    const src = new URLSearchParams(query), out = new URLSearchParams();
    for (const f of SCREEN_FIELDS) { const v = src.get(f); if (v !== null && v !== "") out.set(f, v.slice(0, 80)); }
    return out.toString();
  }
  function saveScreen(name, query) {
    name = String(name || "").trim().slice(0, 40);
    if (!name) return false;
    const list = screens().filter((x) => x.name.toLowerCase() !== name.toLowerCase());
    list.unshift({ name, query: cleanQuery(query) });
    set(KEYS.screens, JSON.stringify(list.slice(0, 20)));
    return true;
  }
  const deleteScreen = (name) => set(KEYS.screens, JSON.stringify(screens().filter((x) => x.name !== name)));

  // ---------- "since your last visit" for watchlist stocks ----------
  /** Keep two snapshots: the latest data day seen and the one before it, so changes stay visible all day. */
  function rollSeen(asOf, stocks, prev = json(KEYS.seen, null)) {
    const cur = {};
    for (const r of stocks) cur[r.ticker] = { price: r.price, signal: r.signal, quant: r.quant };
    let next;
    if (!prev || !prev.cur) next = { as_of: asOf, prev: null, prev_as_of: null, cur };
    else if (prev.as_of === asOf) next = { ...prev, cur: { ...prev.cur, ...cur } };
    else next = { as_of: asOf, prev: prev.cur, prev_as_of: prev.as_of, cur };
    return next;
  }
  /** What changed for one stock between the two snapshots: price move, signal change, quant move of 0.2 or more. */
  function changeOf(seen, r) {
    const was = seen && seen.prev && seen.prev[r.ticker];
    if (!was) return null;
    const out = {};
    if (was.price > 0 && r.price > 0) out.price = r.price / was.price - 1;
    if (was.signal && r.signal && was.signal !== r.signal) out.signal = was.signal;
    if (typeof was.quant === "number" && typeof r.quant === "number" && Math.abs(r.quant - was.quant) >= 0.2) out.quant = r.quant - was.quant;
    return out;
  }
  function noteVisit(asOf, stocks) {
    const next = rollSeen(asOf, stocks);
    set(KEYS.seen, JSON.stringify(next));
    return next;
  }

  // ---------- backup and restore ----------
  const OWN = (k) => typeof k === "string" && k.startsWith(P) && k.length < 120;
  function ownKeys() {
    const out = [];
    if (!store) return out;
    for (let i = 0; i < store.length; i++) { const k = store.key(i); if (OWN(k)) out.push(k); }
    return out.sort();
  }
  function backup(now = new Date()) {
    const data = {};
    for (const k of ownKeys()) data[k] = get(k);
    return { app: "StockScope", kind: "settings-backup", version: 1, saved: now.toISOString(), data };
  }
  /** Check a backup file before restoring it. Returns { ok, data, summary } or { ok: false, error }. */
  function readBackup(text) {
    let b;
    if (typeof text !== "string" || text.length > 4e6) return { ok: false, error: "That file is too large to be a StockScope backup." };
    try { b = JSON.parse(text); } catch { return { ok: false, error: "That file isn't a StockScope backup (it isn't valid JSON)." }; }
    if (!b || b.app !== "StockScope" || b.kind !== "settings-backup" || typeof b.data !== "object" || !b.data) return { ok: false, error: "That file isn't a StockScope backup." };
    if (b.version > 1) return { ok: false, error: "That backup came from a newer version of StockScope. Reload the page and try again." };
    const data = {};
    for (const [k, v] of Object.entries(b.data)) if (OWN(k) && typeof v === "string") data[k] = v;
    return { ok: true, data, saved: b.saved, summary: describe(data) };
  }
  /** A short description of what a backup (or this browser) holds, for the restore confirmation. */
  function describe(data) {
    const parse = (k, d) => { try { return JSON.parse(data[k]) ?? d; } catch { return d; } };
    const wl = parse(P + "watchlist", []).length;
    const paper = parse(P + "paper.v1", null);
    const ports = paper && Array.isArray(paper.portfolios) ? paper.portfolios.length : paper ? 1 : 0;
    const sv = parse(KEYS.screens, []).length;
    const parts = [`${wl} watchlist stock${wl === 1 ? "" : "s"}`, `${ports} paper portfolio${ports === 1 ? "" : "s"}`, `${sv} saved screen${sv === 1 ? "" : "s"}`];
    if (RISK[data[KEYS.risk]]) parts.push(`risk level ${RISK[data[KEYS.risk]].name}`);
    return parts.join(", ");
  }
  const KEEP = P + "nocount";   // a page-view opt-out survives a restore or a clear: it's a privacy choice
  function restore(data) {
    for (const k of ownKeys()) if (k !== KEEP) store.removeItem(k);
    for (const [k, v] of Object.entries(data)) if (OWN(k)) set(k, v);
    applyColors(); applyLook();
  }
  function clearAll() { for (const k of ownKeys()) if (k !== KEEP) store.removeItem(k); applyColors(); applyLook(); }

  // a preview link like https://…/?look=aurora#/ switches the look and remembers it
  if (typeof location !== "undefined") {
    const q = new URLSearchParams(location.search).get("look");
    if (q && LOOKS[q]) set(KEYS.look, q === "classic" ? null : q);
  }
  applyColors();   // as early as possible, before the first paint of colored numbers
  applyLook();

  const API = { LOOKS, look, setLook, applyLook, RISK, riskLevel, setRiskLevel, riskFits, colorMode, setColorMode, applyColors, screens, saveScreen, deleteScreen, cleanQuery,
    SCREEN_FIELDS, rollSeen, changeOf, noteVisit, backup, readBackup, describe, restore, clearAll, ownKeys };
  if (typeof window !== "undefined") window.Prefs = API;
  if (typeof module !== "undefined") module.exports = API;
})();
