/* The plain-English summary at the top of each stock page, built only from numbers shown further down the page:
   the factor grades (strengths and weaknesses), the risk level, the price trend and timing signal, and an upcoming
   earnings date. It summarizes; it doesn't recommend. */
(function () {
  const ORDER = ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"];
  const rank = (g) => { const i = ORDER.indexOf(g); return i < 0 ? 99 : i; };

  // strengths read as nouns ("Fast growth and strong profits"), weaknesses as clauses ("but it's expensive")
  const GOOD = {
    growth: "fast growth", profitability: "strong profits", value: "a low price for what it earns",
    revisions: "analysts raising their forecasts", momentum: "strong recent price gains", safety: "steadier than its peers",
  };
  const WEAK = {
    value: "it's expensive", growth: "growth is slow", profitability: "profits are thin",
    revisions: "analysts are cutting their forecasts", momentum: "the price has lagged", safety: "the shares swing more than its peers'",
  };
  const SIGNAL = { "BUY / HOLD": "Buy / hold", "BUY THE DIP": "Buy the dip", "HOLD - DON'T CHASE": "Don't chase",
    "WAIT": "Wait", "WAIT - BREAKING DOWN": "Breaking down", "AVOID / REDUCE": "Avoid" };
  const TREND = { UP: "the price is in an uptrend", DOWN: "the price is in a downtrend", MIXED: "the price trend is mixed" };
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const list = (xs) => (xs.length <= 1 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1]);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const days = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);

  /**
   * x: { grades: {factor: "A-"...}, makes_profit, risk_level, risk_score, trend, signal, next_earnings, as_of }
   * Returns { headline, detail, strengths: [factor], weaknesses: [factor] }.
   */
  function summarize(x) {
    // a company without profits can only be cheap for its sales
    const good = (k) => (k === "value" && x.makes_profit === false ? "a low price for its sales" : GOOD[k]);
    const graded = Object.entries(x.grades || {}).filter(([k, g]) => g && GOOD[k]);
    const strengths = graded.filter(([, g]) => g[0] === "A").sort((a, b) => rank(a[1]) - rank(b[1])).slice(0, 3).map(([k]) => k);
    const weaknesses = graded.filter(([, g]) => g[0] === "D" || g[0] === "F").sort((a, b) => rank(b[1]) - rank(a[1])).slice(0, 2).map(([k]) => k);

    let headline;
    if (strengths.length && weaknesses.length) headline = `${cap(list(strengths.map(good)))}, but ${list(weaknesses.map((k) => WEAK[k]))}.`;
    else if (strengths.length) headline = `${cap(list(strengths.map(good)))}, with no weak grades.`;
    else if (weaknesses.length) headline = `No standout strengths, and ${list(weaknesses.map((k) => WEAK[k]))}.`;
    else if (graded.length) headline = "Middle of the pack: no grade stands out either way.";
    else headline = "Not enough data yet to grade this stock.";

    const parts = [];
    if (x.risk_level) parts.push(`${x.risk_level} risk${Number.isFinite(x.risk_score) ? ` (${x.risk_score.toFixed(1)} of 10)` : ""}`);
    if (TREND[x.trend]) parts.push(TREND[x.trend] + (SIGNAL[x.signal] ? ` (timing signal: ${SIGNAL[x.signal]})` : ""));
    let detail = parts.length ? cap(parts.join(", and ")) + "." : "";
    if (x.next_earnings && x.as_of) {
      const n = days(x.as_of, x.next_earnings);
      if (n >= 0 && n <= 14) {
        const [, m, d] = x.next_earnings.split("-");
        detail += ` Earnings report ${n === 0 ? "today" : n === 1 ? "tomorrow" : `on ${MONTHS[+m - 1]} ${+d}`}: prices often jump either way.`;
      }
    }
    return { headline, detail: detail.trim(), strengths, weaknesses };
  }

  /** The same input built from a stock page's data file. */
  function fromStock(d) {
    const grades = {};
    for (const [k, v] of Object.entries((d.grades && d.grades.factors) || {})) grades[k] = v && v.grade;
    const f = d.fundamentals || {};
    return summarize({ grades, makes_profit: f.trailing_pe > 0 || f.forward_pe > 0, risk_level: d.risk && d.risk.level, risk_score: d.risk && d.risk.score,
      trend: d.signals && d.signals.trend, signal: d.signals && d.signals.action, next_earnings: d.next_earnings, as_of: d.quote && d.quote.date });
  }

  const API = { summarize, fromStock };
  if (typeof window !== "undefined") window.Verdict = API;
  if (typeof module !== "undefined") module.exports = API;
})();
