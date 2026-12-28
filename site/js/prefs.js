/* Personal settings, stored only in this browser (localStorage): the visitor's risk level, up/down colors,
   saved screener views, a snapshot of their watchlist for "since your last visit", and backup / restore of
   everything StockScope keeps here. No accounts and nothing sent anywhere. */
(function () {
  const P = "stockscope.";
  const KEYS = { risk: P + "risk", colors: P + "colors", screens: P + "screens", seen: P + "seen", look: P + "look",
    accent: P + "accent", level: P + "level", text: P + "text", calm: P + "calm", privacy: P + "privacy",
    home: P + "home", start: P + "start", sectors: P + "sectors", alertsOff: P + "alerts.off" };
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
  // "standard" is each look's own pair: blue and red in Daily, green and red in the older looks. "green" only matters in Daily.
  const COLORS = ["cvd", "green"];
  const colorMode = () => (COLORS.includes(get(KEYS.colors)) ? get(KEYS.colors) : "standard");
  function applyColors(mode = colorMode()) {
    if (typeof document === "undefined") return;
    if (COLORS.includes(mode)) document.documentElement.dataset.colors = mode;
    else delete document.documentElement.dataset.colors;
  }
  const setColorMode = (m) => { set(KEYS.colors, COLORS.includes(m) ? m : null); applyColors(); };
  /** The choices Settings offers for a look: [value, name, note]. */
  const colorChoices = (l = look()) => [
    ...(l === "daily" ? [["standard", "Blue and red", "This look's own colors. Easy to tell apart with red-green color blindness."], ["green", "Green and red", "The usual market colors."]]
      : [["standard", "Green and red", "The usual market colors."]]),
    ["cvd", "Blue and orange", "Easier to tell apart with red-green color blindness."]];

  // ---------- look: Daily is the site's look; Aurora and Classic are the older ones ----------
  // Only "aurora" or "classic" is ever stored; no value (or an old preview value such as "neon") means Daily.
  const LOOKS = {
    daily: { name: "Daily", note: "A white page like a newspaper's, with serif headlines and a black bar. Light or dark.", bar: "#121212" },
    aurora: { name: "Aurora", note: "Deep indigo with a violet-to-cyan glow behind glass panels. Always dark.", bar: "#0B0820" },
    classic: { name: "Classic", note: "White and blue, or dark gray. Follows your device or your choice below.", bar: "" },
  };
  const look = () => (["aurora", "classic"].includes(get(KEYS.look)) ? get(KEYS.look) : "daily");
  const CLASSIC_BARS = { light: "#ffffff", dark: "#191919" };
  function applyLook(l = look()) {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (l === "classic") delete root.dataset.look; else root.dataset.look = l;
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      m.content = l === "classic" ? CLASSIC_BARS[m.media.includes("dark") ? "dark" : "light"] : LOOKS[l].bar;
    });
  }
  const setLook = (l) => { set(KEYS.look, LOOKS[l] && l !== "daily" ? l : null); applyLook(); };


  // ---------- display: accent color, detail level, text size, calm mode, privacy ----------
  const ACCENTS = { violet: "Violet", cyan: "Cyan", pink: "Pink", lime: "Lime" };
  const LEVELS = {
    beginner: { name: "Beginner", note: "Hides the advanced numbers (RSI, short interest, fund filings, backtests) and adds plain-English notes." },
    standard: { name: "Standard", note: "Everything, with the usual spacing." },
    pro: { name: "Pro", note: "Everything, in tighter tables and cards so more fits on screen." },
  };
  const TEXT_SIZES = { normal: "Normal", large: "Large", larger: "Larger" };
  const accent = () => (ACCENTS[get(KEYS.accent)] ? get(KEYS.accent) : "violet");
  const level = () => (LEVELS[get(KEYS.level)] ? get(KEYS.level) : "standard");
  const textSize = () => (TEXT_SIZES[get(KEYS.text)] ? get(KEYS.text) : "normal");
  const calm = () => get(KEYS.calm) === "1";
  const privacy = () => get(KEYS.privacy) === "1";
  function applyDisplay() {
    if (typeof document === "undefined") return;
    const d = document.documentElement.dataset;
    const put = (k, v) => { if (v) d[k] = v; else delete d[k]; };
    put("accent", accent() === "violet" ? "" : accent());
    put("level", level() === "standard" ? "" : level());
    put("text", textSize() === "normal" ? "" : textSize());
    if (calm()) d.calm = ""; else delete d.calm;
    if (privacy()) d.privacy = ""; else delete d.privacy;
  }
  const setAccent = (v) => { set(KEYS.accent, ACCENTS[v] && v !== "violet" ? v : null); applyDisplay(); };
  const setLevel = (v) => { set(KEYS.level, LEVELS[v] && v !== "standard" ? v : null); applyDisplay(); };
  const setTextSize = (v) => { set(KEYS.text, TEXT_SIZES[v] && v !== "normal" ? v : null); applyDisplay(); };
  const setCalm = (on) => { set(KEYS.calm, on ? "1" : null); applyDisplay(); };
  const setPrivacy = (on) => { set(KEYS.privacy, on ? "1" : null); applyDisplay(); };

  // ---------- Home: which sections show, in what order ----------
  const HOME_SECTIONS = { picks: "Best rated for your risk", mine: "My stocks", today: "What changed", map: "Stock map preview" };
  function homeLayout() {
    const v = json(KEYS.home, {}) || {};
    const ids = Object.keys(HOME_SECTIONS);
    const order = [...new Set([...(Array.isArray(v.order) ? v.order : []).filter((k) => ids.includes(k)), ...ids])];
    return { order, off: new Set((Array.isArray(v.off) ? v.off : []).filter((k) => ids.includes(k))) };
  }
  function setHomeLayout(order, off) {
    const ids = Object.keys(HOME_SECTIONS), clean = [...new Set(order.filter((k) => ids.includes(k)))];
    const offList = [...off].filter((k) => ids.includes(k));
    const isDefault = clean.join() === ids.join() && !offList.length;
    set(KEYS.home, isDefault ? null : JSON.stringify({ order: clean, off: offList }));
  }

  // ---------- start page ----------
  const START_PAGES = { "": "Home", market: "Market", galaxy: "Galaxy", screener: "Screener", portfolio: "Paper portfolio", alerts: "Alerts" };
  const startPage = () => (START_PAGES[get(KEYS.start)] !== undefined && get(KEYS.start) ? get(KEYS.start) : "");
  const setStartPage = (v) => set(KEYS.start, v && START_PAGES[v] !== undefined ? v : null);

  // ---------- sectors you care about (Galaxy group numbers 0-4) ----------
  const N_SECTORS = 6;   // the Galaxy's sector groups (galaxy.js GROUPS)
  const sectors = () => [...new Set((json(KEYS.sectors, []) || []).filter((n) => Number.isInteger(n) && n >= 0 && n < N_SECTORS))].sort();
  const setSectors = (list) => { const v = [...new Set(list.filter((n) => Number.isInteger(n) && n >= 0 && n < N_SECTORS))].sort(); set(KEYS.sectors, v.length && v.length < N_SECTORS ? JSON.stringify(v) : null); };

  // ---------- which alerts to show ----------
  const ALERT_CHOICES = {
    stops: "Stop-loss and target hits", earnings: "Earnings in the next week", signal: "Signal changes", cross: "Trend crosses", rsi: "RSI extremes",
    move: "Big moves", high: "52-week highs", insider: "Insider buys", estimate: "Estimate cuts", estimate_up: "Estimate raises",
  };
  const alertsOff = () => new Set((json(KEYS.alertsOff, []) || []).filter((k) => ALERT_CHOICES[k]));
  const alertOn = (type) => !alertsOff().has(type);
  function setAlertOn(type, on) {
    const off = alertsOff(); on ? off.delete(type) : off.add(type);
    set(KEYS.alertsOff, off.size ? JSON.stringify([...off]) : null);
  }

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
    for (const r of stocks) cur[r.ticker] = { price: r.close ?? r.price, signal: r.signal, quant: r.quant };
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
    // the paper portfolio page's own backup ({ portfolios: [...] }) restores just the portfolios
    if (b && Array.isArray(b.portfolios) && b.portfolios.length) {
      const data = { [P + "paper.v1"]: JSON.stringify(b) };
      return { ok: true, data, saved: null, summary: describe(data), portfoliosOnly: true };
    }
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
    applyColors(); applyLook(); applyDisplay();
  }
  function clearAll() { for (const k of ownKeys()) if (k !== KEEP) store.removeItem(k); applyColors(); applyLook(); applyDisplay(); }

  // a link like https://…/?look=classic#/ switches the look and remembers it
  if (typeof location !== "undefined") {
    const q = new URLSearchParams(location.search).get("look");
    if (q && LOOKS[q]) set(KEYS.look, q === "daily" ? null : q);
  }
  applyColors();   // as early as possible, before the first paint of colored numbers
  applyLook();
  applyDisplay();

  const API = { LOOKS, look, setLook, applyLook,
    ACCENTS, LEVELS, TEXT_SIZES, accent, level, textSize, calm, privacy, applyDisplay, setAccent, setLevel, setTextSize, setCalm, setPrivacy,
    HOME_SECTIONS, homeLayout, setHomeLayout, START_PAGES, startPage, setStartPage, sectors, setSectors, ALERT_CHOICES, alertsOff, alertOn, setAlertOn, RISK, riskLevel, setRiskLevel, riskFits, colorMode, setColorMode, colorChoices, applyColors, screens, saveScreen, deleteScreen, cleanQuery,
    SCREEN_FIELDS, rollSeen, changeOf, noteVisit, backup, readBackup, describe, restore, clearAll, ownKeys };
  if (typeof window !== "undefined") window.Prefs = API;
  if (typeof module !== "undefined") module.exports = API;
})();
