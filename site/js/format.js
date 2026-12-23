/* Number formatting and small HTML helpers shared by every page. */
(function () {
  const ok = (v) => v !== null && v !== undefined && !Number.isNaN(v) && Number.isFinite(v);

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function pct(v, digits = 1, signed = true) {
    if (!ok(v)) return "—";
    if (+(v * 100).toFixed(digits) === 0) v = 0;   // never "-0.0%"
    const s = (v * 100).toFixed(digits);
    return (signed && v > 0 ? "+" : "") + s + "%";
  }

  /** Signed % wrapped in an up/down span with an arrow, so direction never relies on color alone. */
  function delta(v, digits = 1) {
    if (!ok(v)) return '<span class="muted">—</span>';
    if (+(v * 100).toFixed(digits) === 0) v = 0;
    const cls = v > 0 ? "up" : v < 0 ? "down" : "muted";
    const arrow = v > 0 ? "▲" : v < 0 ? "▼" : "";
    return `<span class="num ${cls}">${arrow ? `<span aria-hidden="true" style="font-size:.7em">${arrow}</span> ` : ""}${pct(v, digits)}</span>`;
  }

  function money(v, digits = 2) {
    if (!ok(v)) return "—";
    return (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function compact(v, prefix = "$") {
    if (!ok(v)) return "—";
    const a = Math.abs(v);
    for (const [u, d] of [["T", 1e12], ["B", 1e9], ["M", 1e6], ["K", 1e3]]) {
      if (a >= d) return (v < 0 ? "-" : "") + prefix + (a / d).toFixed(a / d >= 100 ? 0 : 1) + u;
    }
    return prefix + v.toFixed(0);
  }

  function num(v, digits = 1) {
    if (!ok(v)) return "—";
    return v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function ratio(v, digits = 1) {
    return ok(v) && v > 0 ? num(v, digits) + "×" : "—";
  }

  function grade(g) {
    if (!g) return '<span class="grade g-none" title="Not enough data">–</span>';
    return `<span class="grade g-${g[0]}">${g}</span>`;
  }

  const RISK_STATUS = { Low: ["good", "✓"], Medium: ["warning", "!"], High: ["critical", "!!"] };
  function risk(level, score) {
    if (!level) return "—";
    const [s, icon] = RISK_STATUS[level] || ["warning", "?"];
    return `<span class="status s-${s}"><span class="icon" aria-hidden="true">${icon}</span>${esc(level)}${ok(score) ? ` <span class="muted num">${score.toFixed(1)}</span>` : ""}</span>`;
  }

  // one name per signal everywhere on the site (the Method page uses the same words)
  const NAMES = { "BUY / HOLD": "Buy / hold", "BUY THE DIP": "Buy the dip", "HOLD - DON'T CHASE": "Hold, don't chase",
    "WAIT": "Wait", "WAIT - BREAKING DOWN": "Wait, breaking down", "AVOID / REDUCE": "Avoid / reduce" };
  const signalName = (action) => NAMES[action] || action;
  function signal(action, short = false) {
    if (!action) return '<span class="muted">—</span>';
    let s = "warning", icon = "–";
    if (action.startsWith("BUY")) { s = "good"; icon = "↑"; }
    else if (action.startsWith("AVOID")) { s = "critical"; icon = "↓"; }
    else if (action.startsWith("HOLD")) { s = "serious"; icon = "="; }
    else if (action.includes("BREAKING")) { s = "serious"; icon = "↘"; }
    const text = signalName(action);
    return `<span class="status s-${s}" title="${esc(action)}"><span class="icon" aria-hidden="true">${icon}</span>${esc(text)}</span>`;
  }

  function trend(t) {
    if (!t) return "—";
    const map = { UP: ["up", "▲ Up"], DOWN: ["down", "▼ Down"], MIXED: ["muted", "◆ Mixed"] };
    const [c, l] = map[t] || ["muted", t];
    return `<span class="${c}">${l}</span>`;
  }

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  /** "2026-12-18" or "2026-12-18 19:40 UTC" -> "Dec 18, 2026" ("Dec 18" with short). Anything else is returned as is. */
  function date(d, short = false) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? ""));
    if (!m) return esc(d || "—");
    const md = `${MONTHS[+m[2] - 1]} ${+m[3]}`;
    return short ? md : `${md}, ${m[1]}`;
  }

  /** The date in New York, where the market is: "2026-12-23". */
  const nyDay = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  /** What to call a market day: "today" only on that day, otherwise its date ("Dec 22"). */
  const dayName = (day, now) => (day === nyDay(now) ? "today" : date(day, true));
  /** The same after a verb: "rose today", "rose on Dec 22". */
  const onDay = (day, now) => (day === nyDay(now) ? "today" : `on ${date(day, true)}`);

  const F = { nyDay, dayName, onDay, ok, esc, pct, delta, money, compact, num, ratio, grade, risk, signal, signalName, trend, date };
  if (typeof window !== "undefined") window.F = F;
  if (typeof module !== "undefined") module.exports = F;
})();
