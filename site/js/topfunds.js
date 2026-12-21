/* Top 10 funds of the week: ETFs ranked by the projected growth of what they own (data/topfunds.json,
   built by pipeline/topfunds.py). Each fund's number is broken into what each holding adds, so the
   ranking can be checked rather than trusted. */
(function () {
  const F = typeof window !== "undefined" ? window.F : require("./format.js");

  /** How many points of a fund's projected growth each holding adds (holdings without a forecast add nothing). */
  function drivers(fund) {
    const hs = (fund.holdings || []).filter((h) => F.ok(h.growth) && F.ok(h.weight) && h.weight > 0);
    const w = hs.reduce((s, h) => s + h.weight, 0);
    if (!w) return [];
    return hs.map((h) => ({ ticker: h.ticker, name: h.name, pts: (h.weight * h.growth) / w, weight: h.weight, growth: h.growth, on_list: h.on_list }))
      .sort((a, b) => b.pts - a.pts);
  }

  /** What to call a holding: its ticker if it's a plain US one, else a short company name (005930.KQ -> Samsung Electronics). */
  function label(h) {
    if (/^[A-Z]{1,5}(-[A-Z])?$/.test(h.ticker || "")) return h.ticker;
    const n = String(h.name || h.ticker || "").replace(/\b(Co|Corp|Corporation|Inc|Ltd|Limited|plc|SA|AG|NV|JSC|GDR|ADR|Holdings?|Group|Ordinary|Shares|Class [A-Z]|Regulation S|Manufacturing)\b\.?/gi, " ")
      .replace(/[-,]/g, " ").replace(/\s+/g, " ").trim();
    return n.split(" ").slice(0, 2).join(" ") || h.ticker;
  }

  /** "+12.4 pts" style text for a share of growth. */
  const pts = (v) => (F.ok(v) ? (v >= 0 ? "+" : "−") + Math.abs(v * 100).toFixed(1) + " pts" : "—");

  /** Monday ISO date -> "Dec 21 to 27, 2026" (or across months, "Dec 28 to Jan 3, 2027"). */
  function weekLabel(monday) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(monday || "");
    if (!m) return F.esc(monday || "");
    const a = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])), b = new Date(a.getTime() + 6 * 864e5);
    const mon = (d) => d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
    return mon(a) === mon(b) ? `${mon(a)} ${a.getUTCDate()} to ${b.getUTCDate()}, ${b.getUTCFullYear()}`
      : `${mon(a)} ${a.getUTCDate()} to ${mon(b)} ${b.getUTCDate()}, ${b.getUTCFullYear()}`;
  }

  const API = { drivers, pts, weekLabel, label };
  if (typeof module !== "undefined") module.exports = API;
  if (typeof window === "undefined") return;
  window.TopFunds = API;

  const tk = (h) => (h.on_list ? `<a class="tkr" href="#/stock/${encodeURIComponent(h.ticker)}">${F.esc(h.ticker)}</a>` : `<b>${F.esc(label(h))}</b>`);
  /** A forecast, with a note when the ranking held it to its cap. */
  const fc = (v) => F.pct(v, 0) + (F.ok(v) && (v > 1 || v < -0.5) ? `<br><span class="small muted">counted as ${v > 1 ? "+100%" : "−50%"}</span>` : "");
  const fee = (v) => (F.ok(v) ? (v * 100).toFixed(2).replace(/0$/, "") + "%" : "—");

  /** The bar: one segment per holding, as wide as the points it adds. */
  function bar(fund, max) {
    const ds = drivers(fund).filter((d) => d.pts > 0);
    const scale = 100 / max;
    return `<div class="tf-bar" role="img" aria-label="${F.esc(`Projected growth ${F.pct(fund.growth)}, mostly from ${ds.slice(0, 3).map(label).join(", ")}`)}">
      ${ds.map((d, i) => `<span class="tf-seg${i < 3 ? " lead" : ""}" style="width:${(d.pts * scale).toFixed(2)}%" title="${F.esc(`${label(d)}: ${pts(d.pts)} (${F.pct(d.weight, 1, false)} of the fund, expected to grow ${F.pct(d.growth, 0)})`)}">${i < 3 && d.pts * scale > 7 ? F.esc(label(d)) : ""}</span>`).join("")}
    </div>`;
  }

  function fundCard(f, max, note) {
    const ds = drivers(f), s = f.stats || {};
    const drag = ds.filter((d) => d.pts < 0);
    return `<li class="card tf-card" id="tf-${F.esc(f.ticker)}">
      <div class="tf-head">
        <span class="tf-rank" aria-label="Rank ${f.rank}">${f.rank}</span>
        <div class="tf-id"><h2><span class="tf-tkr">${F.esc(f.ticker)}</span> <span class="tf-name">${F.esc(f.name)}</span></h2>
          <p class="card-sub">${F.esc(f.category || f.theme || "")}${f.category || f.theme ? ", " : ""}fee ${fee(f.expense)} a year, ${F.compact(f.assets)} in the fund</p></div>
        <div class="tf-growth"><b class="num">${F.pct(f.growth)}</b><span class="small muted">projected growth</span></div>
      </div>
      ${bar(f, max)}
      <p class="small tf-why">Most of it comes from ${ds.slice(0, 3).map((d) => `${tk(d)} <span class="num">${pts(d.pts)}</span>`).join(", ")}.
        ${drag.length ? `${drag.map(tk).join(", ")} ${drag.length > 1 ? "pull" : "pulls"} it down.` : ""}
        Based on its top ${f.holdings.length} holdings, ${F.pct(f.coverage, 0, false)} of the fund.</p>
      ${note ? `<div class="tf-take"><h3>This week's take</h3><p>${F.esc(note)}</p></div>` : ""}
      <dl class="tf-stats">
        <div><dt>Past year</dt><dd>${F.delta(s.change_1y)}</dd></div>
        <div><dt>This year</dt><dd>${F.delta(s.change_ytd)}</dd></div>
        <div><dt>Worst drop, past year ${F.tip ? F.tip("drawdown") : ""}</dt><dd class="num">${F.pct(s.max_drop, 0)}</dd></div>
        <div><dt>Swings ${F.tip ? F.tip("volatility") : ""}</dt><dd class="num">${F.pct(s.volatility, 0, false)} a year</dd></div>
      </dl>
      <details class="tf-more"><summary>Holdings and their forecasts</summary>
        <div class="table-wrap"><table>
          <thead><tr><th>Holding</th><th class="r">Share of fund</th><th class="r">Sales growth</th><th class="r">Earnings growth</th><th class="r">Adds</th></tr></thead>
          <tbody>${f.holdings.map((h) => `<tr><td style="white-space:normal">${tk(h)} <span class="small muted">${F.esc(h.name)}</span></td>
            <td class="r num">${F.pct(h.weight, 1, false)}</td><td class="r num">${fc(h.rev)}</td><td class="r num">${fc(h.eps)}</td>
            <td class="r num">${F.ok(h.growth) ? pts((h.weight * h.growth) / f.coverage) : '<span class="muted">no forecast</span>'}</td></tr>`).join("")}</tbody>
        </table></div>
        <p class="small muted">Forecasts are analysts' consensus for next fiscal year. Sales growth counts 60% and earnings growth 40%, each held between −50% and +100%.</p>
      </details>
    </li>`;
  }

  window.topFundsPage = async function (app) {
    let d;
    try {
      const r = await fetch("data/topfunds.json", { cache: "no-cache" });
      if (!r.ok) throw new Error(r.status);
      d = await r.json();
    } catch {
      app.innerHTML = `<h1>Top 10 funds of the week</h1><p class="muted">This week's ranking hasn't been built yet. It's made with <code>python -m pipeline.build</code>.</p>`;
      return;
    }
    const ranked = d.ranked.filter((f) => f.rank), top = ranked.slice(0, 10), rest = ranked.slice(10);
    const skipped = d.ranked.filter((f) => !f.rank);
    const notes = d.notes || {}, picks = notes.picks || {};
    const max = Math.max(...top.map((f) => f.growth), 0.01);
    const spy = d.ranked.find((f) => f.ticker === "SPY");

    app.innerHTML = `
      <div class="tf-top">
        <h1>Top 10 funds of the week</h1>
        <p class="tf-week">Week of ${weekLabel(d.week)}</p>
        <p class="muted tf-lede">${d.universe_size} popular ETFs, ranked by how fast the companies inside them are expected to grow next year.
          Each bar is built from the fund's holdings, so you can see which companies carry it.
          ${spy ? `For scale, the S&amp;P 500 (SPY) comes out at <b>${F.pct(spy.growth)}</b>.` : ""}</p>
        <p class="beg small">Projected growth isn't a forecast of the fund's price. It's what analysts expect the companies' sales and profits to grow,
          and fast growth is often already priced in. Look at the worst drop too: the top of this list usually swings the most.</p>
      </div>

      ${notes.summary ? `<section class="card tf-summary"><h2>This week's take</h2><p>${F.esc(notes.summary)}</p>
        ${notes.written_on ? `<p class="small muted">Written ${F.date(notes.written_on)} from the week's news and earnings. Not advice.</p>` : ""}
        ${(notes.sources || []).length ? `<details class="tf-more"><summary>Sources</summary><ul class="small tf-src">${notes.sources.map((x) =>
          `<li><a href="${F.esc(x.url)}" target="_blank" rel="noopener noreferrer">${F.esc(x.title)}</a></li>`).join("")}</ul></details>` : ""}</section>` : ""}

      <ol class="tf-list">${top.map((f) => fundCard(f, max, picks[f.ticker])).join("")}</ol>

      <div class="grid cols-2" style="margin-top:16px">
        <section class="card"><h2>The rest of the ranking</h2>
          <p class="card-sub">Places 11 to ${ranked.length}.</p>
          <div class="table-wrap"><table><thead><tr><th class="r">#</th><th>Fund</th><th class="r">Projected growth</th><th class="r">Past year</th><th class="r">Fee</th></tr></thead>
            <tbody>${rest.map((f) => `<tr><td class="r num">${f.rank}</td><td style="white-space:normal"><b>${F.esc(f.ticker)}</b> <span class="small muted">${F.esc(f.name)}</span></td>
              <td class="r num">${F.pct(f.growth)}</td><td class="r">${F.delta((f.stats || {}).change_1y, 0)}</td><td class="r num">${fee(f.expense)}</td></tr>`).join("")}</tbody></table></div>
        </section>
        <div>
          <section class="card"><h2>Past weeks</h2>
            ${d.history && d.history.length ? `<p class="card-sub">How each week's top 10 has done since, on average, against the S&amp;P 500.</p>
              <div class="table-wrap"><table><thead><tr><th>Week of</th><th>Top 3</th><th class="r">Top 10 since</th><th class="r">S&amp;P 500 since</th></tr></thead>
              <tbody>${d.history.map((h) => `<tr><td class="num">${F.date(h.week)}</td><td>${h.top.slice(0, 3).map((p) => F.esc(p.ticker)).join(", ")}</td>
                <td class="r">${F.delta(h.avg_since)}</td><td class="r">${F.delta(h.spy_since)}</td></tr>`).join("")}</tbody></table></div>`
              : `<p class="muted">This is the first week. From next week, each past top 10 shows here with how it has done since, next to the S&amp;P 500.</p>`}
          </section>
          <section class="card" style="margin-top:16px"><h2>Not ranked this week</h2>
            <p class="card-sub">Funds on the list that didn't qualify, and why.</p>
            <ul class="mini-list">${skipped.map((f) => `<li><span><b>${F.esc(f.ticker)}</b> <span class="small muted">${F.esc(f.name)}</span></span><span class="small">${F.esc(f.excluded)}</span></li>`).join("")}</ul>
          </section>
        </div>
      </div>

      <section class="card" style="margin-top:16px"><h2>How the ranking works</h2>
        <ul class="tf-how">
          <li>For each fund, take its top holdings (usually 10) and look up analysts' consensus for each company's sales growth and earnings growth next fiscal year.</li>
          <li>Blend them, 60% sales and 40% earnings, each held between −50% and +100% so one wild forecast can't decide a fund's place.</li>
          <li>Average across the holdings by how much of the fund each one is. Holdings without a forecast are left out, and the share that's covered is shown on every fund.</li>
          <li>Funds under $1 billion, with fees over 1% a year, leveraged or inverse, or with forecasts for less than a fifth of the fund aren't ranked.</li>
          <li>The ranking is made once a week, on ${F.date(d.ranked_on)} this week, and stays put until next Monday. Returns and risk update every weekday.</li>
        </ul>
        <p class="small muted">Fund data and forecasts from Yahoo Finance. This is research to start from, not a recommendation to buy anything. Past returns and analysts' forecasts are often wrong.</p>
      </section>`;

  };
})();
