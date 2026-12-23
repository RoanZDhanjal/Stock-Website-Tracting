/* Congress trades: stock trades members of Congress reported in the past year (data/congress.json,
   built by pipeline/congress.py from the House Clerk's and the Senate's disclosure filings).
   Pages: #/congress (overview), #/congress?m=<member id> (one member), #/congress?t=<TICKER> (one stock).
   The stock page shows a short card from the same file. */
(function () {
  const F = typeof window !== "undefined" ? window.F : require("./format.js");

  const SIDE = { buy: "Buy", sell: "Sell", sell_part: "Partial sell", exchange: "Exchange" };
  const OWNER = { self: "Self", spouse: "Spouse", joint: "Joint", child: "Child" };
  const isBuy = (t) => t.x === "buy";
  const isSell = (t) => t.x === "sell" || t.x === "sell_part";

  /** "$1K–$15K", "$1M–$5M", "Over $50M", "$15" for an exact small amount. */
  function amt(lo, hi) {
    const k = (v) => F.compact(v).replace(/\.0(?=[KMB])/, "");
    if (!F.ok(lo)) return "—";
    if (!F.ok(hi)) return `Over ${k(lo - 1)}`;
    if (lo === hi) return F.money(lo, 0);
    return `${k(lo - (lo % 1000 === 1 ? 1 : 0))}–${k(hi)}`;
  }

  /** A trade's size for adding up: the middle of its reported range (the low end for "Over $50M"). */
  const mid = (t) => (F.ok(t.hi) ? (t.lo + t.hi) / 2 : F.ok(t.lo) ? t.lo : 0);

  /** A date `days` before an ISO date, as ISO. */
  function daysBefore(iso, days) {
    const d = new Date(iso + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - days);
    return d.toISOString().slice(0, 10);
  }

  /** Totals for a set of trades: counts, estimated dollars bought and sold, last report. */
  function stats(trades) {
    const s = { n: trades.length, buys: 0, sells: 0, bought: 0, sold: 0, stocks: new Set(), last: null };
    for (const t of trades) {
      if (isBuy(t)) { s.buys++; s.bought += mid(t); }
      if (isSell(t)) { s.sells++; s.sold += mid(t); }
      if (t.t) s.stocks.add(t.t);
      if (!s.last || t.fd > s.last) s.last = t.fd;
    }
    s.stocks = s.stocks.size;
    return s;
  }

  /** Per stock: buys, sells and estimated net dollars (bought minus sold), biggest moves first. */
  function netByStock(trades) {
    const by = new Map();
    for (const t of trades) {
      if (!t.t || !(isBuy(t) || isSell(t))) continue;
      const r = by.get(t.t) || { t: t.t, name: t.a, buys: 0, sells: 0, bought: 0, sold: 0, members: new Set(), last: "" };
      if (isBuy(t)) { r.buys++; r.bought += mid(t); } else { r.sells++; r.sold += mid(t); }
      r.members.add(t.m);
      if ((t.dt || t.fd) > r.last) r.last = t.dt || t.fd;
      by.set(t.t, r);
    }
    return [...by.values()].map((r) => ({ ...r, net: r.bought - r.sold, members: r.members.size }))
      .sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || b.buys + b.sells - a.buys - a.sells);
  }

  /** Stocks the most members bought (or sold) since `since`, then by trade count. */
  function popular(trades, since, side = "buy") {
    const pick = side === "buy" ? isBuy : isSell;
    const rows = netByStock(trades.filter((t) => (t.dt || t.fd) >= since && pick(t)));
    const key = side === "buy" ? "buys" : "sells";
    return rows.sort((a, b) => b.members - a.members || b[key] - a[key] || (side === "buy" ? b.bought - a.bought : b.sold - a.sold));
  }

  /** How a member's stock buys have done since each trade, against the S&P 500 over the same days. */
  function copyScore(trades) {
    const xs = trades.filter((t) => isBuy(t) && (t.k === "stock" || t.k === "option") && F.ok(t.r) && F.ok(t.rs));
    if (xs.length < 3) return null;
    const avg = (k) => xs.reduce((s, t) => s + t[k], 0) / xs.length;
    return { n: xs.length, avg: avg("r"), spy: avg("rs"), beat: xs.filter((t) => t.r > t.rs).length };
  }

  /** The trades matching a filter: {m, t, chamber, party, side ("buy"/"sell"), stocks (true = stocks and options only), q}. */
  function filter(d, f) {
    const mem = new Map(d.members.map((m) => [m.id, m]));
    const q = (f.q || "").trim().toLowerCase();
    return d.trades.filter((t) => {
      const m = mem.get(t.m) || {};
      if (f.m && t.m !== f.m) return false;
      if (f.t && t.t !== f.t) return false;
      if (f.chamber && m.chamber !== f.chamber) return false;
      if (f.party && m.party !== f.party) return false;
      if (f.side === "buy" && !isBuy(t)) return false;
      if (f.side === "sell" && !isSell(t)) return false;
      if (f.stocks && !(t.t && (t.k === "stock" || t.k === "option"))) return false;
      if (q && !(String(m.name || "").toLowerCase().includes(q) || String(t.t || "").toLowerCase() === q || String(t.a || "").toLowerCase().includes(q))) return false;
      return true;
    });
  }

  /** "D, CA-11" / "R, Senate, AL" for a member. */
  function seat(m) {
    if (!m) return "";
    const party = m.party && m.party !== "?" ? m.party + ", " : "";
    if (m.chamber === "senate") return `${party}${m.state || ""} senator`;
    return `${party}${m.state || ""}${F.ok(m.district) ? "-" + (m.district || "at large") : ""}`;
  }

  /** When a trade was made, in words: its date, or why there isn't one. */
  function when(t) {
    if (t.dt) return { text: F.date(t.dt), known: true };
    if (t.wd) return { text: `Form says ${F.date(t.wd)}`, known: false };      // a slip: dated after the report itself
    return { text: t.ocr ? "Date not readable" : "No date given", known: false };
  }

  /** What a report in a member's list holds: "12 trades", "replaced by a corrected report" ... */
  function filingNote(f) {
    if (f.status === "paper") return "paper filing, not read automatically";
    if (f.by) return "replaced by a corrected report";
    const g = f.gaps || {}, lost = [];
    if (g.pages) lost.push(`${g.pages} page${g.pages === 1 ? "" : "s"}`);
    if (g.rows) lost.push(`${g.rows} line${g.rows === 1 ? "" : "s"}`);
    return `${f.n.toLocaleString()} trade${f.n === 1 ? "" : "s"}${lost.length ? `, ${lost.join(" and ")} not readable` : ""}`;
  }

  const API = { when, filingNote, amt, mid, stats, netByStock, popular, copyScore, filter, seat, daysBefore };
  if (typeof module !== "undefined") module.exports = API;
  if (typeof window === "undefined") return;
  window.Congress = API;

  // ---------- rendering ----------
  let onSite = new Set();
  const PAGE = 50;

  async function data() {
    const [d, s] = await Promise.all([window.SS.load("data/congress.json"), window.SS.summary().catch(() => ({ stocks: [] }))]);
    onSite = new Set((s.stocks || []).map((r) => r.ticker));
    return d;
  }

  const tick = (t) => (t.t ? (onSite.has(t.t) ? `<a class="tkr" href="#/stock/${encodeURIComponent(t.t)}">${F.esc(t.t)}</a>` : `<b>${F.esc(t.t)}</b>`) : "");
  const sideTag = (t) => {
    const b = isBuy(t), s = isSell(t);
    return `<span class="cg-side ${b ? "up" : s ? "down" : "muted"}">${b ? '<span aria-hidden="true">▲</span> ' : s ? '<span aria-hidden="true">▼</span> ' : ""}${SIDE[t.x] || F.esc(t.x || "—")}</span>`;
  };
  const kindNote = (t) => (t.k === "option" ? ' <span class="pill">option</span>' : t.k === "bond" ? ' <span class="pill">bond</span>' : t.k === "fund" ? ' <span class="pill">fund</span>' : "");
  const memberLink = (m) => (m ? `<a href="#/congress?m=${encodeURIComponent(m.id)}">${F.esc(m.name)}</a>` : "");
  const since = (t) => (F.ok(t.r) ? F.delta(t.r, 0) : '<span class="muted">—</span>');

  function tradeRows(d, trades, { member = true } = {}) {
    const mem = new Map(d.members.map((m) => [m.id, m]));
    const docs = new Map(d.filings.map((f) => [f.doc, f]));
    return trades.map((t) => {
      const m = mem.get(t.m), f = docs.get(t.d), w = when(t);
      const report = `reported ${F.date(t.fd, true)}`;
      const link = f ? `<a href="${F.esc(f.url)}" target="_blank" rel="noopener noreferrer" title="Open the original filing">${report}<span class="sr-only">, open the original filing</span></a>` : report;
      const what = `${tick(t)}${t.t ? " " : ""}<span class="${t.t ? "small muted" : ""}">${F.esc(t.a)}</span>${kindNote(t)}${t.ocr ? ' <span class="pill" title="Read by text recognition from a scanned paper form. Check the original before relying on it.">scanned</span>' : ""}${t.n ? `<div class="small muted cg-note">${F.esc(t.n)}</div>` : ""}`;
      return `<tr role="row">
        <td role="cell" class="num cg-when">${w.known ? w.text : `<span class="small">${F.esc(w.text)}</span>`}${!w.known && t.nd ? `<div class="small muted">by ${F.date(t.nd, true)}</div>` : ""}<div class="small muted">${link}</div></td>
        ${member ? `<td role="cell" class="cg-who">${memberLink(m)}<div class="small muted">${F.esc(seat(m))}</div></td>` : ""}
        <td role="cell" class="cg-type">${sideTag(t)}<div class="small muted">${OWNER[t.o] || ""}</div></td>
        <td role="cell" class="cg-what">${what}</td>
        <td role="cell" class="r num cg-amt">${amt(t.lo, t.hi)}</td>
        <td role="cell" class="r cg-since"><span class="cg-since-l">Stock since </span>${since(t)}</td>
      </tr>`;
    }).join("");
  }

  function tradeTable(d, trades, opts = {}) {
    return `<div class="table-wrap"><table class="cg-trades" role="table">
      <thead role="rowgroup"><tr role="row"><th role="columnheader">Traded</th>${opts.member === false ? "" : '<th role="columnheader">Member</th>'}<th role="columnheader">Trade</th>
        <th role="columnheader">Asset</th><th role="columnheader" class="r">Amount</th>
        <th role="columnheader" class="r"><span title="How the stock has moved since the trade date">Stock since</span></th></tr></thead>
      <tbody role="rowgroup">${tradeRows(d, trades, opts)}</tbody></table></div>`;
  }

  /** A paged trade list: the first 50, then a button for more. */
  function pagedTrades(el, d, trades, opts = {}) {
    let shown = Math.min(PAGE, trades.length);
    const senate = new Set(d.filings.filter((f) => f.chamber === "senate").map((f) => f.doc));
    const draw = () => {
      el.innerHTML = trades.length ? `${trades.slice(0, shown).some((t) => senate.has(t.d)) ? `<p class="small muted">Click "reported" to open the original filing. The Senate's site asks you to accept its terms first: do that once, then click the link again.</p>` : '<p class="small muted">Click "reported" to open the original filing.</p>'}
        ${tradeTable(d, trades.slice(0, shown), opts)}
        <p class="small muted cg-count">Showing ${shown.toLocaleString()} of ${trades.length.toLocaleString()} trades.
        ${shown < trades.length ? `<button type="button" class="btn cg-more">Show ${Math.min(PAGE * 4, trades.length - shown).toLocaleString()} more</button>` : ""}</p>`
        : '<p class="muted">No trades match.</p>';
      el.querySelector(".cg-more")?.addEventListener("click", () => {
        const focusRow = shown;
        shown = Math.min(trades.length, shown + PAGE * 4);
        draw();
        el.querySelectorAll("tbody tr")[focusRow]?.querySelector("a, td")?.focus?.();
      });
    };
    draw();
  }

  /** Bars for the biggest net buys and sells: one row per stock, bought to the right, sold to the left. */
  function netBars(rows) {
    if (!rows.length) return '<p class="muted small">No stock trades in the past year.</p>';
    const max = Math.max(...rows.map((r) => Math.abs(r.net)), 1);
    return `<ul class="cg-net" aria-label="Estimated net buying by stock">${rows.map((r) => {
      const w = (Math.abs(r.net) / max) * 50;
      const label = `${r.t}: ${r.net >= 0 ? "bought" : "sold"} about ${F.compact(Math.abs(r.net))} more than ${r.net >= 0 ? "sold" : "bought"} (${r.buys} buy${r.buys === 1 ? "" : "s"}, ${r.sells} sell${r.sells === 1 ? "" : "s"})`;
      return `<li title="${F.esc(label)}"><span class="cg-net-t">${tick(r)}</span>
        <span class="cg-net-track" aria-hidden="true"><span class="cg-net-bar ${r.net >= 0 ? "pos" : "neg"}" style="${r.net >= 0 ? "left:50%" : `left:${50 - w}%`};width:${Math.max(w, 0.8).toFixed(2)}%"></span></span>
        <span class="cg-net-v num">${r.net >= 0 ? "+" : "−"}${F.compact(Math.abs(r.net))}</span><span class="sr-only">${F.esc(label)}</span></li>`;
    }).join("")}</ul>
    <p class="small muted cg-net-key"><span><span class="cg-key pos" aria-hidden="true"></span> net bought</span> <span><span class="cg-key neg" aria-hidden="true"></span> net sold</span>
      <span class="cg-net-how">Estimated from the middle of each reported range.</span></p>`;
  }

  function statList(s, extra = "") {
    return `<dl class="cg-stats">
      <div><dt>Trades</dt><dd class="num">${s.n.toLocaleString()}</dd></div>
      <div><dt>Buys</dt><dd class="num">${s.buys.toLocaleString()} <span class="small muted">≈ ${F.compact(s.bought)}</span></dd></div>
      <div><dt>Sells</dt><dd class="num">${s.sells.toLocaleString()} <span class="small muted">≈ ${F.compact(s.sold)}</span></dd></div>
      <div><dt>Last report</dt><dd>${F.date(s.last)}</dd></div>${extra}
    </dl>`;
  }

  function copyLine(c, who) {
    if (!c) return "";
    return `<p class="cg-copy">${F.esc(who)}'s ${c.n.toLocaleString()} stock buys are ${c.avg >= 0 ? "up" : "down"} <b class="num">${F.pct(Math.abs(c.avg), 0, false)}</b> on average since the trade,
      against ${c.spy >= 0 ? "a gain" : "a loss"} of <b class="num">${F.pct(Math.abs(c.spy), 0, false)}</b> for the S&amp;P 500 over the same days. ${c.beat.toLocaleString()} of ${c.n.toLocaleString()} beat it.</p>`;
  }

  function featuredCard(d, m) {
    const trades = d.trades.filter((t) => t.m === m.id);
    const s = stats(trades);
    const net = netByStock(trades).slice(0, 6);
    return `<section class="card cg-feat" aria-labelledby="cg-f-${F.esc(m.id)}">
      <div class="cg-feat-head">
        <h2 id="cg-f-${F.esc(m.id)}"><a href="#/congress?m=${encodeURIComponent(m.id)}">${F.esc(m.name)}</a></h2>
        <span class="pill">${F.esc(seat(m))}</span>
      </div>
      ${m.note ? `<p class="card-sub">${F.esc(m.note)}</p>` : ""}
      ${statList(s)}
      ${copyLine(copyScore(trades), m.name.split(" ").slice(-1)[0])}
      <h3>Biggest net buys and sells</h3>
      ${netBars(net)}
      <h3>Latest trades</h3>
      <ul class="mini-list cg-latest">${trades.slice(0, 5).map((t) => `<li><span>${sideTag(t)} ${tick(t) || `<span class="small">${F.esc(t.a.slice(0, 40))}</span>`}${kindNote(t)}</span>
        <span class="small muted num">${amt(t.lo, t.hi)}, ${F.date(t.dt || t.nd || t.fd, true)}</span></li>`).join("") || '<li class="muted">No trades reported in the past year.</li>'}</ul>
      <p><a class="btn" href="#/congress?m=${encodeURIComponent(m.id)}">All ${s.n.toLocaleString()} trades</a></p>
    </section>`;
  }

  function popTable(rows, side) {
    if (!rows.length) return '<p class="muted">None in this period.</p>';
    return `<div class="table-wrap"><table><thead><tr><th>Stock</th><th class="r">Members</th><th class="r">${side === "buy" ? "Buys" : "Sells"}</th><th class="r">≈ Amount</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td><a class="tkr" href="#/congress?t=${encodeURIComponent(r.t)}" title="Every Congress trade in ${F.esc(r.t)}">${F.esc(r.t)}</a></td><td class="r num">${r.members}</td>
        <td class="r num">${side === "buy" ? r.buys : r.sells}</td><td class="r num">${F.compact(side === "buy" ? r.bought : r.sold)}</td></tr>`).join("")}</tbody></table></div>`;
  }

  function sourceNote(d) {
    const paper = d.filings.filter((f) => f.status === "paper").length;
    const ocr = d.trades.filter((t) => t.ocr).length;
    return `<section class="card" style="margin-top:16px" id="cg-about"><h2>Where this comes from</h2>
      <ul class="tf-how">
        <li>The STOCK Act makes members of Congress report each trade over $1,000 within 45 days, as a dollar range rather than an exact amount.
          House reports come from the <a href="https://disclosures-clerk.house.gov/FinancialDisclosure" target="_blank" rel="noopener noreferrer">House Clerk</a>,
          Senate reports from the <a href="https://efdsearch.senate.gov/search/" target="_blank" rel="noopener noreferrer">Senate's disclosure site</a>.</li>
        <li>${d.filings.length.toLocaleString()} reports filed since ${F.date(d.since)} are read here, every weekday.
          A report that was later corrected counts once.
          ${ocr ? `${ocr.toLocaleString()} trades, marked "scanned", come from paper forms read by text recognition, so a name or date there can be off. The "reported" date on every trade opens its filing, so you can check.` : ""}
          ${paper ? `${paper} handwritten or unusual paper filings can't be read automatically and are listed on each member's page instead.` : ""}</li>
        <li>"Stock since" is how the stock's price has moved from the trade date to the latest close, without dividends. For options it's the underlying stock, not the option.</li>
        <li>A member's trades are often made by a spouse, a child or a family trust, and some are in accounts run by a broker. Seeing a trade weeks later and copying it is not the same trade.</li>
      </ul>
      <p class="small muted">Updated ${F.date(d.updated)}. Parties from the congress-legislators project. Not advice.</p>
    </section>`;
  }

  function overview(app, d) {
    const latest = d.trades[0] ? d.trades[0].fd : d.updated.slice(0, 10);
    const cut = daysBefore(latest, 90);
    const all = stats(d.trades);
    const nMembers = new Set(d.trades.map((t) => t.m)).size;
    const mem = new Map(d.members.map((m) => [m.id, m]));
    const featured = (d.featured || []).map((id) => mem.get(id)).filter(Boolean);
    const byMember = [...d.members].map((m) => ({ m, s: stats(d.trades.filter((t) => t.m === m.id)) })).filter((x) => x.s.n)
      .sort((a, b) => b.s.n - a.s.n);

    app.innerHTML = `
      <div class="tf-top">
        <h1>Congress trades</h1>
        <p class="muted tf-lede">${all.n.toLocaleString()} trades that ${nMembers} members of Congress reported in the past year, read from the official House and Senate filings.
          See what they bought and sold, and how those stocks have done since.</p>
        <p class="beg small">Members have up to 45 days to report a trade and give a dollar range, not an exact amount. Many trades are made by a spouse, a child or a family trust.</p>
      </div>

      <div class="grid cols-2 cg-featured">${featured.map((m) => featuredCard(d, m)).join("")}</div>

      <div class="grid cols-2" style="margin-top:16px">
        <section class="card"><h2>Most bought, past 90 days</h2><p class="card-sub">By how many members bought, since ${F.date(cut)}.</p>${popTable(popular(d.trades, cut, "buy").slice(0, 10), "buy")}</section>
        <section class="card"><h2>Most sold, past 90 days</h2><p class="card-sub">By how many members sold, since ${F.date(cut)}.</p>${popTable(popular(d.trades, cut, "sell").slice(0, 10), "sell")}</section>
      </div>

      <section class="card" style="margin-top:16px" id="cg-latest">
        <h2>Latest trades</h2>
        <div class="filters" role="group" aria-label="Filter trades">
          <label>Chamber <select id="cg-chamber"><option value="">Both</option><option value="house">House</option><option value="senate">Senate</option></select></label>
          <label>Party <select id="cg-party"><option value="">Any</option><option value="D">Democrats</option><option value="R">Republicans</option><option value="I">Independents</option></select></label>
          <label>Trade <select id="cg-side"><option value="">Buys and sells</option><option value="buy">Buys</option><option value="sell">Sells</option></select></label>
          <label><input type="checkbox" id="cg-stocks" checked> Stocks and options only</label>
          <input type="search" id="cg-q" placeholder="Member or ticker" aria-label="Filter by member name or ticker">
        </div>
        <div id="cg-list"></div>
      </section>

      <section class="card" style="margin-top:16px"><h2>Who trades most</h2>
        <p class="card-sub">Members by number of trades reported in the past year.</p>
        <div class="table-wrap"><table><thead><tr><th>Member</th><th class="r">Trades</th><th class="r">Buys</th><th class="r">Sells</th><th class="r">Stocks</th><th>Last report</th></tr></thead>
          <tbody id="cg-members">${memberRows(byMember.slice(0, 20))}</tbody></table></div>
        ${byMember.length > 20 ? `<p><button type="button" class="btn" id="cg-all-members">Show all ${byMember.length} members</button></p>` : ""}
      </section>
      ${sourceNote(d)}`;

    const list = document.getElementById("cg-list");
    const val = (id) => document.getElementById(id);
    const redraw = () => pagedTrades(list, d, filter(d, {
      chamber: val("cg-chamber").value, party: val("cg-party").value, side: val("cg-side").value,
      stocks: val("cg-stocks").checked, q: val("cg-q").value,
    }));
    ["cg-chamber", "cg-party", "cg-side", "cg-stocks"].forEach((id) => val(id).addEventListener("change", redraw));
    let timer;
    val("cg-q").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(redraw, 200); });
    redraw();
    val("cg-all-members")?.addEventListener("click", (e) => {
      document.getElementById("cg-members").innerHTML = memberRows(byMember);
      e.target.remove();
    });
  }

  function memberRows(rows) {
    return rows.map(({ m, s }) => `<tr><td>${memberLink(m)} <span class="small muted">${F.esc(seat(m))}</span></td><td class="r num">${s.n.toLocaleString()}</td>
      <td class="r num">${s.buys.toLocaleString()}</td><td class="r num">${s.sells.toLocaleString()}</td><td class="r num">${s.stocks}</td><td class="num">${F.date(s.last)}</td></tr>`).join("");
  }

  function memberPage(app, d, id) {
    const m = d.members.find((x) => x.id === id);
    if (!m) {
      app.innerHTML = `<h1>Member not found</h1><p>No trades are on file for <code>${F.esc(id)}</code> in the past year.</p><p><a class="btn" href="#/congress">All Congress trades</a></p>`;
      return;
    }
    const trades = d.trades.filter((t) => t.m === id);
    const s = stats(trades);
    const net = netByStock(trades);
    const filings = d.filings.filter((f) => f.m === id);
    const chamber = m.chamber === "senate" ? "Senate" : "House";
    app.innerHTML = `
      <p class="small"><a href="#/congress">All Congress trades</a></p>
      <h1 data-title="${F.esc(m.name)}, Congress trades">${F.esc(m.name)}</h1>
      <p class="muted">${F.esc(seat(m))}, ${chamber}${m.former ? ", no longer in Congress" : ""}. ${F.esc(m.note || "")}</p>
      ${statList(s, `<div><dt>Different stocks</dt><dd class="num">${s.stocks}</dd></div>`)}
      ${copyLine(copyScore(trades), m.name.split(" ").slice(-1)[0])}
      <div class="grid cols-2" style="margin-top:16px">
        <section class="card"><h2>Net buying by stock</h2><p class="card-sub">Estimated dollars bought minus sold over the past year, biggest first.</p>
          ${netBars(net.slice(0, 12))}
          ${net.length > 12 ? `<details class="tf-more"><summary>All ${net.length} stocks</summary>
            <div class="table-wrap"><table><thead><tr><th>Stock</th><th class="r">Buys</th><th class="r">Sells</th><th class="r">≈ Net</th></tr></thead>
            <tbody>${net.map((r) => `<tr><td>${tick(r)}</td><td class="r num">${r.buys}</td><td class="r num">${r.sells}</td><td class="r num">${r.net >= 0 ? "+" : "−"}${F.compact(Math.abs(r.net))}</td></tr>`).join("")}</tbody></table></div></details>` : ""}
        </section>
        <section class="card"><h2>Reports filed</h2><p class="card-sub">Each one opens the original filing.${m.chamber === "senate" ? " The Senate's site asks you to accept its terms first: do that once, then click again." : ""}</p>
          <ul class="mini-list">${filings.map((f) => `<li><a href="${F.esc(f.url)}" target="_blank" rel="noopener noreferrer">${F.date(f.filed)}</a>
            <span class="small muted">${filingNote(f)}</span></li>`).join("")}</ul>
        </section>
      </div>
      <section class="card" style="margin-top:16px"><h2>All trades</h2>
        <div class="filters" role="group" aria-label="Filter trades">
          <label>Trade <select id="cg-side"><option value="">Buys and sells</option><option value="buy">Buys</option><option value="sell">Sells</option></select></label>
          <label><input type="checkbox" id="cg-stocks"> Stocks and options only</label>
          <input type="search" id="cg-q" placeholder="Ticker or name" aria-label="Filter by ticker or asset name">
        </div>
        <div id="cg-list"></div>
      </section>
      ${sourceNote(d)}`;
    const list = document.getElementById("cg-list");
    const val = (x) => document.getElementById(x);
    const redraw = () => pagedTrades(list, d, filter(d, { m: id, side: val("cg-side").value, stocks: val("cg-stocks").checked, q: val("cg-q").value }), { member: false });
    ["cg-side", "cg-stocks"].forEach((x) => val(x).addEventListener("change", redraw));
    let timer;
    val("cg-q").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(redraw, 200); });
    redraw();
  }

  function stockTradesPage(app, d, ticker) {
    const trades = d.trades.filter((t) => t.t === ticker);
    const s = stats(trades);
    const who = new Set(trades.map((t) => t.m)).size;
    app.innerHTML = `
      <p class="small"><a href="#/congress">All Congress trades</a></p>
      <h1>Congress trades in ${F.esc(ticker)}</h1>
      <p class="muted">${trades.length ? `${who} member${who === 1 ? "" : "s"} reported ${s.n} trade${s.n === 1 ? "" : "s"} in the past year.` : "No member reported a trade in this stock in the past year."}
        ${onSite.has(ticker) ? `<a href="#/stock/${encodeURIComponent(ticker)}">Open the ${F.esc(ticker)} page</a>.` : ""}</p>
      ${trades.length ? statList(s) : ""}
      <section class="card" style="margin-top:16px"><h2>Trades</h2><div id="cg-list"></div></section>
      ${sourceNote(d)}`;
    pagedTrades(document.getElementById("cg-list"), d, trades);
  }

  window.congressPage = async function (app, params) {
    let d;
    try {
      d = await data();
    } catch {
      app.innerHTML = window.SS.failed("Congress trades");
      return;
    }
    const m = params.get("m"), t = params.get("t");
    if (m) memberPage(app, d, m);
    else if (t) stockTradesPage(app, d, t.toUpperCase());
    else overview(app, d);
  };

  /** The card on a stock page: who in Congress traded it in the past year. */
  window.congressCard = async function (el, ticker) {
    let d;
    try { d = await window.SS.load(`data/congress/${encodeURIComponent(ticker)}.json`); }     // this stock's trades only
    catch (err) {
      if (err.status !== 404) { el.innerHTML = '<p class="muted small">Congress trades didn\'t load. Reload the page to try again.</p>'; return; }
      d = { trades: [], members: [] };
    }
    const trades = d.trades;
    if (!trades.length) { el.innerHTML = `<p class="muted">No member of Congress reported trading ${F.esc(ticker)} in the past year.</p>`; return; }
    const s = stats(trades);
    const mem = new Map(d.members.map((m) => [m.id, m]));
    const who = new Set(trades.map((t) => t.m)).size;
    el.innerHTML = `<p>${who} member${who === 1 ? "" : "s"}: ${s.buys} buy${s.buys === 1 ? "" : "s"} (≈ ${F.compact(s.bought)}) and ${s.sells} sell${s.sells === 1 ? "" : "s"} (≈ ${F.compact(s.sold)}) reported in the past year.</p>
      <ul class="mini-list">${trades.slice(0, 5).map((t) => `<li><span>${sideTag(t)} ${memberLink(mem.get(t.m))}${kindNote(t)}</span><span class="small muted num">${amt(t.lo, t.hi)}, ${F.date(t.dt || t.nd || t.fd, true)}</span></li>`).join("")}</ul>
      <p class="small"><a href="#/congress?t=${encodeURIComponent(ticker)}">All ${s.n} Congress trades in ${F.esc(ticker)}</a></p>`;
  };
})();
