/* StockScope single-page app: hash router + pages. Data comes from static JSON built by
   pipeline/build.py, so the site can be hosted anywhere (GitHub Pages, any static host). */
(function () {
  const app = document.getElementById("app");
  const cache = {};
  const WL_KEY = "stockscope.watchlist";
  const FACTOR_NAMES = { value: "Value", growth: "Growth", profitability: "Profitability", momentum: "Momentum", revisions: "Revisions", safety: "Safety" };

  // ---------- data ----------
  const KEEP = 30 * 60e3;     // a tab left open looks for a newer build after this long
  async function load(path) {
    const had = cache[path];
    if (had && Date.now() - had.at < KEEP) return had.data;
    const now = { at: Date.now() };
    now.data = fetch(path, { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw Object.assign(new Error(`${path}: HTTP ${r.status}`), { status: r.status });
      return r.json();
    }).catch((err) => {
      if (had) return had.data;                             // keep showing what was there
      if (cache[path] === now) delete cache[path];          // a failed download is tried again next time
      throw err;
    });
    cache[path] = now;
    return now.data;
  }
  /** The day's build with the latest prices laid over it (live.js). */
  const summary = async () => Live.overlay(await load("data/summary.json"));

  /** What to show when a page's data didn't arrive, with a way to try again. */
  function failed(what) {
    return `<h1>Couldn't load ${F.esc(what)}</h1>
      <p>${navigator.onLine === false ? "You're offline, and this page isn't saved on this device yet. It will load when you're connected again."
        : "The download didn't finish. Check your connection and try again; if it keeps happening, the site may be updating, which takes a few minutes."}</p>
      <p><button type="button" class="btn primary" data-retry>Try again</button> <a class="btn" href="#/">Go to Home</a></p>`;
  }
  document.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) route(); });

  // ---------- watchlist (stored in this browser only) ----------
  const watchlist = {
    get() { try { return new Set(JSON.parse(localStorage.getItem(WL_KEY) || "[]")); } catch { return new Set(); } },
    toggle(t) {
      const s = this.get();
      s.has(t) ? s.delete(t) : s.add(t);
      localStorage.setItem(WL_KEY, JSON.stringify([...s]));
      return s.has(t);
    },
  };
  function starBtn(t) {
    const on = watchlist.get().has(t);
    return `<button class="star ${on ? "on" : ""}" data-star="${F.esc(t)}" aria-pressed="${on}" title="${on ? "Remove from" : "Add to"} my watchlist">${on ? "★" : "☆"}</button>`;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-star]");
    if (!b) return;
    e.preventDefault();
    const on = watchlist.toggle(b.dataset.star);
    document.querySelectorAll(`[data-star="${b.dataset.star}"]`).forEach((x) => {
      x.classList.toggle("on", on); x.textContent = on ? "★" : "☆"; x.setAttribute("aria-pressed", on);
      x.title = `${on ? "Remove from" : "Add to"} my watchlist`;
    });
  });

  // ---------- theme ----------
  const themeBtn = document.getElementById("theme-toggle");
  const savedTheme = localStorage.getItem("stockscope.theme");
  const barColor = (t) => document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    if (t && !document.documentElement.dataset.look) m.content = t === "dark" ? "#191919" : "#ffffff";   // a look sets its own bar color
  });
  if (savedTheme) { document.documentElement.dataset.theme = savedTheme; barColor(savedTheme); }
  /** "light", "dark", or "" to follow the device. */
  function setTheme(t) {
    if (t) { document.documentElement.dataset.theme = t; localStorage.setItem("stockscope.theme", t); barColor(t); }
    else {
      delete document.documentElement.dataset.theme; localStorage.removeItem("stockscope.theme");
      if (!document.documentElement.dataset.look) document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = m.media.includes("dark") ? "#191919" : "#ffffff"; });
    }
  }
  themeBtn.addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
    setTheme(dark ? "light" : "dark");
    route(); // redraw charts with the new colors
  });

  // ---------- search ----------
  const searchList = (s) => [...s.stocks, ...(s.extra || []).filter((e) => !e.ended).map((e) => ({ ticker: e.ticker, company: e.name, category: "Prices only", extra: true }))];
  window.Search.init(() => summary().then(searchList));
  const footer = () => summary().then((s) => {
    document.getElementById("footer-meta").textContent =
      `${Live.stamp(s)}. Prices update through the trading day, with a delay; grades and signals update every weekday evening${s.price_day > s.as_of ? ` (now from the ${F.date(s.as_of, true)} close)` : ""}. Sources: Yahoo Finance via yfinance, SEC EDGAR filings, and StockScope's research list (sources cited on each stock page).`;
  }).catch(() => {});
  footer();

  // ---------- phone menu: the "More" button in the bottom tab bar ----------
  const moreBtn = document.getElementById("more-btn"), moreMenu = document.getElementById("more-menu");
  const MORE_PAGES = new Set(["market", "topfunds", "galaxy", "compare", "congress", "investors", "learn", "method", "about", "settings"]);
  const closeMore = (focusBtn) => {
    if (moreMenu.hidden) return;
    moreMenu.hidden = true; moreBtn.setAttribute("aria-expanded", "false");
    if (focusBtn) moreBtn.focus();
  };
  moreBtn.addEventListener("click", () => {
    if (!moreMenu.hidden) return closeMore(false);
    moreMenu.hidden = false; moreBtn.setAttribute("aria-expanded", "true");
    moreMenu.querySelector("a").focus();
  });
  // a tap outside an open menu only closes it: it must not also press whatever is underneath
  document.addEventListener("click", (e) => {
    if (moreMenu.hidden || e.target.closest(".tabbar")) return;
    e.preventDefault(); e.stopPropagation(); closeMore(false);
  }, true);
  window.addEventListener("scroll", () => closeMore(false), { passive: true });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMore(true); });
  moreMenu.addEventListener("click", (e) => { if (e.target.closest("a")) closeMore(false); });

  // ---------- desktop "More" menu in the top bar ----------
  const navMoreBtn = document.getElementById("nav-more-btn"), navMore = document.getElementById("nav-more-menu");
  const NAV_MORE_PAGES = new Set(["compare", "investors", "learn", "method", "about", "settings"]);
  const closeNavMore = (focusBtn) => {
    if (navMore.hidden) return;
    navMore.hidden = true; navMoreBtn.setAttribute("aria-expanded", "false");
    if (focusBtn) navMoreBtn.focus();
  };
  navMoreBtn.addEventListener("click", () => {
    if (!navMore.hidden) return closeNavMore(false);
    navMore.hidden = false; navMoreBtn.setAttribute("aria-expanded", "true");
  });
  document.addEventListener("click", (e) => {
    if (navMore.hidden || e.target.closest(".nav-more")) return;
    e.preventDefault(); e.stopPropagation(); closeNavMore(false);
  }, true);
  // Tab past the menu closes it (a mouse click outside is handled above, so it isn't passed on to the page)
  let pointerAt = 0;
  document.addEventListener("pointerdown", () => { pointerAt = Date.now(); }, true);
  navMore.parentElement.addEventListener("focusout", (e) => {
    if (Date.now() - pointerAt < 250 || !e.relatedTarget || navMore.parentElement.contains(e.relatedTarget)) return;
    closeNavMore(false);
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeNavMore(!navMore.hidden && navMore.contains(document.activeElement)); });
  navMore.addEventListener("click", (e) => { if (e.target.closest("a")) closeNavMore(false); });

  // a page change (back button, a link elsewhere) closes both menus
  window.addEventListener("hashchange", () => {
    closeMore(false); closeNavMore(false);
    const si = document.getElementById("search-input");   // a search you left behind doesn't follow you to the next page
    if (si && document.activeElement !== si) { si.value = ""; si.setAttribute("aria-expanded", "false"); document.getElementById("search-list").hidden = true; }
  });

  // "Skip to content" moves focus to the page itself, without changing the address
  document.querySelector(".skip")?.addEventListener("click", (e) => { e.preventDefault(); app.focus(); app.scrollIntoView(); });

  // ---------- shared bits ----------
  const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
  const link = (t) => `<a class="tkr" href="#/stock/${encodeURIComponent(t)}">${F.esc(t)}</a>`;
  const quantCell = (q) => (F.ok(q) ? `<span class="num"><b>${q.toFixed(2)}</b></span>` : '<span class="muted">—</span>');

  function quantBlock(g) {
    if (!g || !F.ok(g.quant)) return '<p class="muted">Not enough data to rate.</p>';
    return `<div class="quant"><div class="quant-num">${g.quant.toFixed(2)}</div>
      <div style="flex:1"><div><b>${F.esc(g.label)}</b> <span class="muted small">· rank ${g.rank} of ${g.out_of}</span></div>
      <div class="quant-bar" role="img" aria-label="Quant score ${g.quant.toFixed(2)} out of 5"><span style="width:${((g.quant - 1) / 4) * 100}%"></span></div>
      <div class="muted small">1 = bottom of the list · 5 = top</div></div></div>`;
  }

  function stockRow(r, cols) {
    return `<tr>${cols.map((c) => `<td class="${c.cls || ""}">${c.cell(r)}</td>`).join("")}</tr>`;
  }

  function setNav(name) {
    document.querySelectorAll("[data-nav]").forEach((a) => {
      a.classList.toggle("active", a.dataset.nav === name);
      a.dataset.nav === name ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
    });
    moreBtn.classList.toggle("active", MORE_PAGES.has(name));
    navMoreBtn.classList.toggle("active", NAV_MORE_PAGES.has(name));
    const nav = document.querySelector(".nav"), on = nav.querySelector("a.active");
    if (on && nav.scrollWidth > nav.clientWidth) {   // mobile: scroll the nav row so the current page is in view
      const a = on.getBoundingClientRect(), n = nav.getBoundingClientRect();
      nav.scrollLeft += a.left - n.left - (n.width - a.width) / 2;
    }
  }

  // ---------- pages ----------
  let heatRange = "change_1d";     // kept while the page redraws with newer prices
  /** The market page: everything the old front page showed, one click from Home. */
  async function market() {
    setNav("market");
    const s = await summary();
    const stocks = s.stocks;
    const by = (k, dir = -1) => [...stocks].filter((r) => F.ok(r[k])).sort((a, b) => dir * (a[k] - b[k]));
    const gainers = by("change_1d").slice(0, 5), losers = by("change_1d", 1).slice(0, 5);
    const dips = stocks.filter((r) => r.signal === "BUY THE DIP");
    const insiders = stocks.filter((r) => r.insider_buys > 0).sort((a, b) => b.insider_buys - a.insider_buys);
    const owned = [...stocks].filter((r) => r.funds.length).sort((a, b) => b.funds.length - a.funds.length).slice(0, 6);
    const up = stocks.filter((r) => r.change_1d > 0).length;
    const alertDays = [...new Set((s.alerts || []).map((a) => a.date))].sort().reverse();
    const latestSig = (s.alerts || []).filter((a) => a.type === "signal" && a.date === alertDays[0]);
    const recentSig = latestSig.length ? latestSig
      : (s.alerts || []).filter((a) => a.type === "signal" && alertDays.slice(0, 5).includes(a.date));
    const li = (r, right) => `<li><span>${starBtn(r.ticker)} ${link(r.ticker)} <span class="co small">${F.esc(r.company)}</span></span><span>${right}</span></li>`;

    app.innerHTML = `
      <h1>${F.dayName(s.price_day) === "today" ? "Today's market" : `The market on ${F.date(s.price_day, true)}`}</h1>
      <p class="muted">${Live.stamp(s)}. ${up} of ${stocks.length} stocks on the list ${s.price_at ? "are up" : "rose"}. Sparklines show the last 3 months. ${Live.basis(s)}</p>

      <div class="grid cols-4">
        ${s.benchmarks.map((b) => `
          <div class="card tile">
            <span class="label">${F.esc(b.name)} <span class="muted">(${b.ticker})</span></span>
            <div class="bench"><div><div class="value">${F.money(b.price)}</div>
              <div class="delta">${F.delta(b.change_1d, 2)} ${F.onDay(s.price_day)} · ${F.pct(b.change_ytd)} YTD</div></div>
              ${Charts.sparkline(b.spark)}</div>
          </div>`).join("")}
      </div>

      <div class="card" style="margin-top:20px">
        <h2>Signal changes ${latestSig.length ? `on ${Alerts.niceDate(alertDays[0])}` : "this week"} <a class="small" href="#/alerts">All alerts</a></h2>
        <p class="card-sub">Stocks whose timing signal changed at the latest close. ${(s.alerts || []).filter((a) => a.date === alertDays[0]).length} alerts in total that day, including crosses, big moves and new highs.</p>
        ${recentSig.length ? `<ul class="alert-list cols">${recentSig.slice(0, 12).map((a) => Alerts.alertRow(a)).join("")}</ul>
          ${recentSig.length > 12 ? `<p class="small"><a href="#/alerts?days=1&types=signal">${recentSig.length - 12} more</a></p>` : ""}`
          : '<p class="muted">No signal changes in the last week.</p>'}
      </div>

      <div class="card" style="margin-top:16px">
        <h2>Biggest moves ${F.onDay(s.price_day)}</h2>
        <div class="grid cols-2" style="gap:24px">
          <div><p class="card-sub">Up</p><ul class="mini-list">${gainers.map((r) => li(r, F.delta(r.change_1d))).join("")}</ul></div>
          <div><p class="card-sub">Down</p><ul class="mini-list">${losers.map((r) => li(r, F.delta(r.change_1d))).join("")}</ul></div>
        </div>
        <p class="small" style="margin-top:10px">Looking for the best-rated stocks? They're on <a href="#/">Home</a>, matched to your risk level.</p>
      </div>

      <div class="card" style="margin-top:16px">
        <div class="chart-controls"><h2 style="margin:0">Heat map by sector</h2>
          <div class="seg" id="heat-range">${[["change_1d", "1 day"], ["change_5d", "1 week"], ["change_1m", "1 month"], ["change_ytd", "YTD"]]
            .map(([k, l]) => `<button data-k="${k}" class="${k === heatRange ? "on" : ""}">${l}</button>`).join("")}</div></div>
        <div class="heat-scale" id="heat-scale"></div>
        <div class="heat" id="heat" style="margin-top:10px"></div>
      </div>

      <div class="grid cols-3" style="margin-top:16px">
        <div class="card"><h2>Buy-the-dip setups</h2>
          <p class="card-sub">Uptrend (above the 200-day average) with a short-term pullback (RSI under 40).</p>
          ${dips.length ? `<ul class="mini-list">${dips.map((r) => li(r, `<span class="num small">RSI ${F.num(r.rsi, 0)}</span>`)).join("")}</ul>` : '<p class="muted">None right now.</p>'}</div>
        <div class="card"><h2>Insiders buying</h2>
          <p class="card-sub">Open-market purchases by executives or directors in the last 6 months, one of the more meaningful signals.</p>
          ${insiders.length ? `<ul class="mini-list">${insiders.slice(0, 8).map((r) => li(r, `<span class="small">${r.insider_buys} buy${r.insider_buys > 1 ? "s" : ""}</span>`)).join("")}</ul>` : '<p class="muted">No open-market insider buying.</p>'}</div>
        <div class="card"><h2>Superinvestor favorites <a class="small" href="#/investors">All funds</a></h2>
          <p class="card-sub">Stocks on the list owned by the most of the 13 tracked funds, in any amount (latest 13F filings).</p>
          <ul class="mini-list">${owned.map((r) => li(r, `<span class="small">${r.funds.length} fund${r.funds.length > 1 ? "s" : ""}</span>`)).join("")}</ul></div>
      </div>`;

    const drawHeat = (key) => {
      // the same sectors as the Galaxy, Home and Settings
      const groups = Galaxy.GROUPS.map((g, i) => [g[0], stocks.filter((r) => Galaxy.groupOf(r.category) === i)]).filter(([, rs]) => rs.length);
      const lim = key === "change_1d" ? 0.04 : key === "change_5d" ? 0.08 : key === "change_1m" ? 0.15 : 0.5;
      document.getElementById("heat").innerHTML = groups.map(([c, rs]) => {
        const avg = rs.reduce((a, r) => a + (r[key] || 0), 0) / (rs.length || 1);
        return `<div class="heat-group"><h3>${F.esc(c)} <span class="num">${F.pct(avg)}</span> avg</h3><div class="heat-tiles">
          ${[...rs].sort((a, b) => (b.market_cap || 0) - (a.market_cap || 0)).map((r) => {
            const col = Charts.divergingColor(r[key], lim);
            return `<a class="heat-tile ${col.dark ? "dark-ink" : ""}" style="background:${col.bg}" href="#/stock/${r.ticker}" title="${F.esc(r.company)}: ${F.pct(r[key])}">
              <b>${F.esc(r.ticker)}</b><span>${F.pct(r[key])}</span></a>`;
          }).join("")}</div></div>`;
      }).join("");
      const lo = Charts.divergingColor(-lim, lim).bg, mid = Charts.divergingColor(0, lim).bg, hi = Charts.divergingColor(lim, lim).bg;
      document.getElementById("heat-scale").innerHTML =
        `<span class="num">${F.pct(-lim, 0)} or less</span><span class="ramp" style="background:linear-gradient(90deg,${lo},${mid},${hi})"></span><span class="num">${F.pct(lim, 0)} or more</span><span>· tiles sorted by company size</span>`;
    };
    drawHeat(heatRange);
    document.getElementById("heat-range").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      document.querySelectorAll("#heat-range button").forEach((x) => x.classList.toggle("on", x === b));
      heatRange = b.dataset.k;
      drawHeat(heatRange);
    });
  }

  // ---------- home: the daily page ----------
  const RISK_ORDER = ["steady", "balanced", "aggressive"];

  /** Best-rated stocks that fit a risk style, highest quant score first. */
  function picksFor(stocks, style, n, sectors = []) {
    return stocks.filter((r) => F.ok(r.quant) && Prefs.riskFits(r.risk_level, style) && (!sectors.length || sectors.includes(Galaxy.groupOf(r.category))))
      .sort((a, b) => b.quant - a.quant).slice(0, n);
  }
  const headlineOf = (r) => Verdict.summarize({ grades: r.grades || {}, makes_profit: r.makes_profit, risk_level: r.risk_level, risk_score: r.risk_score, trend: r.trend, signal: r.signal }).headline;
  const screenerHref = (style) => `#/screener${Prefs.RISK[style] && Prefs.RISK[style].filter ? "?risk=" + encodeURIComponent(Prefs.RISK[style].filter) : "?risk=any"}`;
  const countFor = (stocks, style) => stocks.filter((r) => Prefs.riskFits(r.risk_level, style)).length;

  /** "My stocks": the watchlist with what changed since the last data day this browser saw. */
  function myStocks(seen, mine, day) {
    if (!mine.length) return "";
    const since = seen && seen.prev_as_of ? F.date(seen.prev_as_of, true) : "";
    const notes = (r) => {
      const c = Prefs.changeOf(seen, r);
      if (!c) return "";
      const out = [];
      if (F.ok(c.price) && Math.abs(c.price) >= 0.0005) out.push(`${F.delta(c.price)} since ${since}`);
      if (c.signal) out.push(`signal was ${F.signal(c.signal, true)}`);
      if (F.ok(c.quant)) out.push(`rating ${c.quant > 0 ? "up" : "down"} ${Math.abs(c.quant).toFixed(2)}`);
      return out.length ? `<div class="small muted">${out.join(" · ")}</div>` : "";
    };
    return `<section class="hp-sec my-stocks" aria-labelledby="mine-h">
      <h2 id="mine-h">My stocks</h2>
      <p class="muted">${since ? `Changes since your last visit (${since} close).` : "Your watchlist. Next time, this shows what changed since your visit."} <a href="#/screener?watch=1&risk=any">Open in the screener</a></p>
      <div class="table-wrap"><table>
        <thead><tr><th><span class="sr-only">Watchlist</span></th><th>Stock</th><th class="r">Price</th><th class="r">${cap(F.dayName(day))}</th><th class="r">Rating ${F.tip("quant")}</th><th>Timing</th></tr></thead>
        <tbody>${mine.slice(0, 8).map((r) => `<tr><td>${starBtn(r.ticker)}</td><td>${link(r.ticker)} <span class="co">${F.esc(r.company)}</span>${notes(r)}</td>
          <td class="r num">${F.money(r.price)}</td><td class="r">${F.delta(r.change_1d)}</td><td class="r">${quantCell(r.quant)}</td>
          <td>${F.signal(r.signal, true)}</td></tr>`).join("")}</tbody>
      </table></div>
      ${mine.length > 8 ? `<p class="small"><a href="#/screener?watch=1&risk=any">All ${mine.length} watchlist stocks</a></p>` : ""}
    </section>`;
  }

  /** The chart under the headline: how the typical stock of each industry has done, best at the top. */
  function industryBars(stocks, key, focus) {
    const rows = Story.industries(stocks, key);
    if (!rows.length) return '<li class="muted">No prices to compare yet.</li>';
    const top = Math.max(0, rows[0].move), low = Math.min(0, rows[rows.length - 1].move), span = (top - low) || 1;
    const lo = low < 0 ? low - span * 0.18 : 0, hi = top > 0 ? top + span * 0.18 : 0, at = (v) => ((v - lo) / (hi - lo)) * 100, zero = at(0);
    return rows.map((g) => {
      const w = Math.abs(at(g.move) - zero), up = g.move >= 0;
      return `<li class="${focus.includes(g.name) ? "on" : ""}"><a href="#/screener?cat=${encodeURIComponent(g.name)}&risk=any" title="${F.esc(`See the ${g.n} stocks`)}">${F.esc(g.name)}</a>
        <span class="hp-track"><i class="${up ? "" : "neg"}" style="left:${(up ? zero : zero - w).toFixed(2)}%;width:${w.toFixed(2)}%"></i><span class="v" style="${up ? `left:calc(${(zero + w).toFixed(2)}% + 6px)` : `right:calc(${(100 - zero + w).toFixed(2)}% + 6px)`}">${F.pct(g.move, key === "change_1d" ? 1 : 0)}</span></span></li>`;
    }).join("");
  }

  let homeRange = "";      // the chart's period once someone picks one; until then it goes with the headline
  async function home() {
    setNav("home");
    const s = await summary();
    const stocks = s.stocks;
    const wl = watchlist.get();
    const mine = stocks.filter((r) => wl.has(r.ticker));
    const seen = Prefs.noteVisit(s.as_of, mine);
    let style = Prefs.riskLevel();
    const mySectors = Prefs.sectors();
    let onlyMine = mySectors.length > 0;
    const { order, off } = Prefs.homeLayout();
    const lead = Story.lead(s), long = Story.longView(s.price_day), news = Story.changes(s);

    const picksHtml = (st) => {
      const secs = onlyMine ? mySectors : [];
      const list = picksFor(stocks, st, 5, secs);
      return `<p class="muted">${st ? F.esc(Prefs.RISK[st].blurb) : "Showing every risk level. Pick the one that fits you."}</p>
      ${mySectors.length ? `<p class="small muted">${onlyMine
          ? `From your sectors: ${mySectors.map((i) => F.esc(Galaxy.GROUPS[i][0])).join(", ")}. <button type="button" class="linkish" id="picks-all">Show all sectors</button>`
          : `From every sector. <button type="button" class="linkish" id="picks-all">Only my sectors</button>`}</p>` : ""}
      ${list.length ? `<ol>${list.map((r) => `<li><a class="nm" href="#/stock/${encodeURIComponent(r.ticker)}">${F.esc(r.company)}</a><span class="sc" title="Rating out of 5">${r.quant.toFixed(2)}</span>
          <p>${F.esc(headlineOf(r))}</p><div class="st">${F.risk(r.risk_level)}${F.signal(r.signal, true)}${starBtn(r.ticker)}</div></li>`).join("")}</ol>
        ${list.some((r) => /AVOID|BREAKING/.test(r.signal || "")) ? `<p class="small muted">The rating compares the company with its peers. Timing looks only at the share price, so a well-rated stock can still say "avoid" while its price is falling.</p>` : ""}` : '<p>No stocks in your sectors fit this risk level. Try a higher level, or show all sectors.</p>'}
      <p style="margin:8px 0 0"><a href="${screenerHref(st)}"><b>See all ${countFor(stocks, st)} ${st ? Prefs.RISK[st].name.toLowerCase() + " " : ""}stocks</b></a></p>`;
    };

    const moves = stocks.filter((r) => F.ok(r.change_1d) && Math.abs(r.change_1d) >= 0.0005).sort((a, b) => b.change_1d - a.change_1d);
    const gains = moves.filter((r) => r.change_1d > 0).slice(0, 3), drops = moves.filter((r) => r.change_1d < 0).slice(-3);
    const best = stocks.filter((r) => F.ok(r.quant) && F.ok(r.risk_score) && Galaxy.corner(r) === 0).length;
    const sigs = (s.alerts || []).filter((a) => a.type === "signal" && a.date === news.day).length;

    const parts = {
      mine: () => myStocks(seen, mine, s.price_day),
      today: () => `<section class="hp-sec" aria-labelledby="news-h">
          <h2 id="news-h">What changed${news.day ? ` ${F.onDay(news.day)}` : ""}</h2>
          <div class="hp-news">
            ${news.items.map((n) => `<article><p class="hp-kick">${F.esc(n.kicker)}</p><h3>${n.tickers.length === 1 ? `<a href="#/stock/${encodeURIComponent(n.tickers[0])}">${F.esc(n.title)}</a>` : F.esc(n.title)}</h3>
              <p>${F.esc(n.text)}${n.tickers.length > 1 ? ` ${n.tickers.map((t) => link(t)).join(" ")}` : ""}</p></article>`).join("")}
            ${gains.length || drops.length ? `<div><p class="hp-kick">Biggest moves ${F.onDay(s.price_day)}</p><ul class="mini-list">${[...gains, ...drops].map((r) => `<li><span>${link(r.ticker)} <span class="muted">${F.esc(r.company)}</span></span>${F.delta(r.change_1d)}</li>`).join("")}</ul></div>` : ""}
          </div>
          <p style="margin:18px 0 0">${sigs ? `${sigs} timing signal${sigs === 1 ? "" : "s"} changed. ` : ""}<a href="#/alerts">See every change</a> or <a href="#/market">the whole market</a>.</p>
        </section>`,
      map: () => `<section class="hp-sec" aria-labelledby="gx-teaser-h"><div class="gx-teaser">
            <a class="gx-mini" href="#/galaxy" tabindex="-1" aria-hidden="true">${Galaxy.miniMap(stocks, style)}</a>
            <div>
              <h2 id="gx-teaser-h">See all ${stocks.length} stocks on one map</h2>
              <p class="muted">Rating against risk. The ${best} strongest stocks with low or medium risk sit in the top-left corner. Tilt it into 3D or switch to a heat map.</p>
              <a class="btn primary" href="#/galaxy">Open the map</a>
            </div>
          </div></section>`,
    };
    const showPicks = !off.has("picks");
    const range = () => homeRange || lead.range;
    const barsHtml = () => industryBars(stocks, range() === "day" ? "change_1d" : long.key, range() === lead.range ? lead.focus : []);

    app.innerHTML = `
      <div class="hp">
        <div class="hp-top${showPicks ? "" : " solo"}">
          <section class="hp-lead">
            <p class="hp-date"><span>${Live.stamp(s)}</span>${s.benchmarks.slice(0, 2).map((b) => `<span>${F.esc(b.name)} ${F.delta(b.change_1d, 2)}</span>`).join("")}</p>
            <h1>${F.esc(lead.title)}</h1>
            <p class="hp-stand">${F.esc(lead.text)}</p>
            <div class="hp-chart-head"><h2>How the typical stock in each industry has moved</h2>
              <div class="seg" role="group" aria-label="Period" id="hp-range">${[["day", s.price_day === F.nyDay() ? "Today" : F.date(s.price_day, true)], ["long", long.label]]
                .map(([k, l]) => `<button type="button" data-k="${k}" aria-pressed="${k === range()}" class="${k === range() ? "on" : ""}">${l}</button>`).join("")}</div></div>
            <ul class="hp-bars${range() === lead.range && lead.focus.length ? " focus" : ""}" id="hp-bars">${barsHtml()}</ul>
            <p class="small muted">The middle stock of each group on our list of ${stocks.length}. Pick an industry to see its stocks.</p>
          </section>
          ${showPicks ? `<section class="hp-panel" aria-labelledby="risk-h">
            <h2 id="risk-h">Best rated for the risk you can take</h2>
            <div class="risk-pick" role="group" aria-labelledby="risk-h">
              ${RISK_ORDER.map((k) => `<button type="button" data-style="${k}" aria-pressed="${style === k}" title="${F.esc(Prefs.RISK[k].blurb)}">${Prefs.RISK[k].name}</button>`).join("")}
            </div>
            <div id="picks" aria-live="polite">${picksHtml(style)}</div>
          </section>` : ""}
        </div>
        ${order.filter((k) => parts[k] && !off.has(k)).map((k) => parts[k]()).join("")}
        <section class="hp-sec hp-new" aria-label="New to investing"><strong>New to investing?</strong>
          <a href="#/learn">Learn the basics in 10 minutes</a><a href="#/portfolio">Practice with pretend money</a><a href="#/method">See how the grades work</a></section>
        <p class="small muted hp-custom"><a href="#/settings?s=home">Choose what Home shows</a></p>
      </div>`;

    const redrawPicks = () => { const el = document.getElementById("picks"); if (el) { el.innerHTML = picksHtml(style); bindPicks(); } };
    const bindPicks = () => document.getElementById("picks-all")?.addEventListener("click", () => { onlyMine = !onlyMine; redrawPicks(); document.getElementById("picks-all")?.focus(); });
    bindPicks();
    document.getElementById("hp-range").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      homeRange = b.dataset.k;
      document.querySelectorAll("#hp-range button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
      const list = document.getElementById("hp-bars");
      list.className = `hp-bars${homeRange === lead.range && lead.focus.length ? " focus" : ""}`;
      list.innerHTML = barsHtml();
    });
    app.querySelectorAll("[data-style]").forEach((b) => b.addEventListener("click", () => {
      style = b.dataset.style;
      Prefs.setRiskLevel(style);
      app.querySelectorAll("[data-style]").forEach((x) => x.setAttribute("aria-pressed", x.dataset.style === style));
      redrawPicks();
      const mm = app.querySelector(".gx-mini"); if (mm) mm.innerHTML = Galaxy.miniMap(stocks, style);
      keyboardScroll();
    }));
  }

  // ---------- galaxy: flat map, 3D and heat map ----------
  let gx = null;   // the live view (map, 3D or heat map), disposed whenever the page or view changes
  const dropGalaxy = () => { if (gx) { gx.dispose(); gx = null; } };

  function gxTip(p, day) {
    const r = p.r, g = r.revenue_growth;
    return `<b>${F.esc(r.ticker)}</b> ${F.esc(r.company)}
      <span class="gx-tip-grp"><i style="background:var(--cat-${p.group + 1})"></i>${F.esc(Galaxy.GROUPS[p.group][0])}</span>
      <dl><div><dt>${cap(F.dayName(day))}</dt><dd>${F.delta(r.change_1d)}</dd></div>
        <div><dt>Risk</dt><dd>${F.risk(r.risk_level, r.risk_score)}</dd></div>
        <div><dt>Quant</dt><dd class="num">${F.ok(r.quant) ? r.quant.toFixed(2) : "—"}</dd></div>
        <div><dt>Revenue growth</dt><dd>${F.ok(g) ? F.delta(g, 0) : '<span class="muted">not reported</span>'}</dd></div>
        <div><dt>Company size</dt><dd class="num">${F.compact(r.market_cap)}</dd></div></dl>
      <a href="#/stock/${encodeURIComponent(r.ticker)}">Open ${F.esc(r.ticker)}'s page</a>`;
  }

  const GX_VIEWS = { map: "Map", "3d": "3D", heat: "Heat map" };
  const GX_HINT = {
    map: "Point at a bubble for its numbers and click to open it. On a phone, tap once for the numbers. With the map selected, arrow keys step through the stocks and Enter opens one.",
    "3d": "Drag to turn it, scroll or pinch to zoom, and point at a sphere for its numbers. Click one to open its page; on a phone, tap once for the numbers.",
    heat: "Bigger tiles are bigger companies. Point at a tile for its numbers and click to open it; on a phone, tap once for the numbers.",
  };

  const GX_INTRO = {
    map: (n) => `All ${n} stocks on one map. Further right is riskier and higher up is better rated, so the strongest stocks with low or medium risk sit in the top-left corner. Bigger bubbles are bigger companies.`,
    "3d": (n) => `The same map tilted into 3D: revenue growth is the depth, so fast growers sit closer to you. Turn it to see which strong, steady stocks are also growing fastest.`,
    heat: (n) => `All ${n} stocks as tiles, grouped by sector. Bigger tiles are bigger companies; the color shows the last day's move or the rating.`,
  };

  async function galaxyPage(params) {
    setNav("galaxy");
    const s = await summary();
    const stocks = s.stocks, style = Prefs.riskLevel(), wl = watchlist.get();
    const { pts, skipped } = Galaxy.layout(stocks);
    let view = GX_VIEWS[params.get("view")] ? params.get("view") : "map";
    let by = params.get("by") === "quant" ? "quant" : "today";
    const mySectors = Prefs.sectors();
    const hidden = new Set(mySectors.length ? Galaxy.GROUPS.map((_, i) => i).filter((i) => !mySectors.includes(i)) : []);
    const has3d = Galaxy.webglOK();
    if (view === "3d" && !has3d) view = "map";

    app.innerHTML = `
      <h1>Galaxy</h1>
      <p class="muted gx-intro" id="gx-intro"></p>
      <div class="card gx-card">
        <div class="gx-bar">
          <div class="seg gx-views" role="group" aria-label="View">
            ${Object.entries(GX_VIEWS).filter(([k]) => k !== "3d" || has3d).map(([k, l]) => `<button type="button" data-view="${k}" aria-pressed="${k === view}" class="${k === view ? "on" : ""}">${l}</button>`).join("")}
          </div>
          <div class="gx-groups" role="group" aria-label="Show or hide groups">
            ${Galaxy.GROUPS.map(([name], i) => `<button type="button" class="gx-grp" data-g="${i}" aria-pressed="${!hidden.has(i)}"><i style="background:var(--cat-${i + 1})"></i>${F.esc(name)}</button>`).join("")}
          </div>
        </div>
        <div class="gx-sub" id="gx-sub"></div>
        <p class="small muted gx-note">${style ? `Stocks outside your <b>${Prefs.RISK[style].name}</b> risk level are faded. <a href="#/settings">Change it</a>.` : `Pick a risk level on <a href="#/">Home</a> or in <a href="#/settings">Settings</a> to fade the stocks that don't fit.`}
          ${wl.size ? " Rings mark your watchlist." : ""}${mySectors.length ? ` Showing <a href="#/settings">your sectors</a>; switch the others on above.` : ""}</p>
        <div class="gx-stage" id="gx-stage" tabindex="0" role="group" aria-roledescription="stock map" aria-label="Stock map. The table below lists every stock.">
          <div class="gx-tip" id="gx-tip" hidden></div>
        </div>
        <p class="small muted gx-hint" id="gx-hint"></p>
      </div>
      <details class="card gx-table">
        <summary>Every stock as a table</summary>
        <div class="table-wrap"><table>
          <thead><tr><th>Stock</th><th>Group</th><th>Corner</th><th class="r">${cap(F.dayName(s.price_day))}</th><th class="r">Risk</th><th class="r">Quant</th><th class="r">Revenue growth</th><th class="r">Company size</th></tr></thead>
          <tbody>${[...pts].sort((a, b) => b.r.quant - a.r.quant).map((p) => `<tr><td>${link(p.r.ticker)} <span class="co">${F.esc(p.r.company)}</span></td>
            <td class="small">${F.esc(Galaxy.GROUPS[p.group][0])}</td><td class="small">${Galaxy.CORNERS[Galaxy.corner(p.r)][0]}</td><td class="r">${F.delta(p.r.change_1d)}</td>
            <td class="r">${F.risk(p.r.risk_level, p.r.risk_score)}</td>
            <td class="r num">${p.r.quant.toFixed(2)}</td><td class="r">${F.ok(p.r.revenue_growth) ? F.delta(p.r.revenue_growth, 0) : "—"}</td>
            <td class="r num">${F.compact(p.r.market_cap)}</td></tr>`).join("")}</tbody>
        </table></div>
        ${skipped.length ? `<p class="small muted">Not shown (missing a risk or quant score): ${F.esc(skipped.join(", "))}.</p>` : ""}
      </details>`;

    const stage = document.getElementById("gx-stage"), tip = document.getElementById("gx-tip"), sub = document.getElementById("gx-sub");
    const showTip = (p, at) => {
      if (!p || !at) { tip.hidden = true; return; }
      tip.innerHTML = gxTip(p, s.price_day); tip.hidden = false;
      const w = stage.clientWidth, x = Math.min(Math.max(at.x + 14, 8), w - tip.offsetWidth - 8);
      const y = at.y + 14 + tip.offsetHeight > stage.clientHeight ? at.y - tip.offsetHeight - 14 : at.y + 14;
      tip.style.transform = `translate(${x}px, ${Math.max(8, y)}px)`;
    };
    const rel = (e) => { const b = stage.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    const open = (p) => { location.hash = `#/stock/${encodeURIComponent(p.r.ticker)}`; };
    let pinned = null;
    const pick = (p, at, kind) => { if (p && kind === "mouse") return open(p); pinned = p; showTip(p, at); };
    const hover = (p, at) => { if (!pinned) showTip(p, at); };

    const legend = () => by === "quant"
      ? `<span>1.5 weaker</span><span class="hm-scale" aria-hidden="true"></span><span>3 average</span><span class="hm-scale up" aria-hidden="true"></span><span>4.5 stronger</span>`
      : `<span>−3% or worse</span><span class="hm-scale" aria-hidden="true"></span><span>no change</span><span class="hm-scale up" aria-hidden="true"></span><span>+3% or better</span>`;
    const drawSub = () => {
      sub.innerHTML = view === "heat" ? `<div class="hm-bar"><div class="seg" role="group" aria-label="Color tiles by">
          <button type="button" data-by="today" aria-pressed="${by === "today"}" class="${by === "today" ? "on" : ""}">1-day move</button>
          <button type="button" data-by="quant" aria-pressed="${by === "quant"}" class="${by === "quant" ? "on" : ""}">Rating</button></div>
          <div class="hm-legend small muted">${legend()}</div></div>`
        : view === "3d" ? `<div class="hm-bar"><p class="small muted" style="margin:0">Revenue growth is the depth: faster growers sit closer to you.</p>
          <button type="button" class="btn small" id="gx-reset">Reset view</button></div>` : "";
      sub.hidden = !sub.innerHTML;
      document.getElementById("gx-reset")?.addEventListener("click", () => { gx && gx.resetView && gx.resetView(); pinned = null; showTip(null); });
      sub.querySelectorAll("[data-by]").forEach((b) => b.addEventListener("click", () => {
        by = b.dataset.by; gx && gx.setColor && gx.setColor(by); drawSub(); remember();
      }));
    };
    const remember = () => history.replaceState(null, "", `#/galaxy?view=${view}${view === "heat" && by === "quant" ? "&by=quant" : ""}`);

    async function show(v, intro) {
      dropGalaxy(); pinned = null; showTip(null);
      stage.querySelectorAll(".gx-loading").forEach((x) => x.remove());
      view = v; stage.dataset.mode = v;
      app.querySelectorAll("[data-view]").forEach((b) => { b.setAttribute("aria-pressed", b.dataset.view === v); b.classList.toggle("on", b.dataset.view === v); });
      document.getElementById("gx-hint").textContent = GX_HINT[v];
      document.getElementById("gx-intro").textContent = GX_INTRO[v](pts.length);
      drawSub();
      if (v === "map") gx = Galaxy.flatMap(stage, stocks, { style, watch: wl, hidden, keyTarget: stage, onHover: hover, onPick: pick });
      else if (v === "heat") gx = Galaxy.heatMap(stage, stocks, { by, style, hidden, onHover: hover, onPick: pick });
      else {
        stage.insertAdjacentHTML("beforeend", '<div class="gx-loading">Loading the 3D view…</div>');
        let h = null;
        try {
          h = await Galaxy.mount(stage, stocks, {
            style, watch: wl, keyTarget: stage, intro,
            onHover: (p, e) => hover(p, p ? rel(e) : null),
            onPick: (p, e) => pick(p, p ? h.project(p) : null, e.pointerType),
          });
        } catch (err) { console.warn(err); }
        stage.querySelectorAll(".gx-loading").forEach((x) => x.remove());
        if (view !== "3d" || !document.getElementById("gx-stage")) { h && h.dispose(); return; }   // switched away while it loaded
        if (!h) return show("map");
        gx = h; gx.setHidden(hidden);
      }
    }
    app.querySelector(".gx-views").addEventListener("click", (e) => {
      const b = e.target.closest("[data-view]"); if (!b || b.dataset.view === view) return;
      const from = view; show(b.dataset.view, from === "map"); remember();
    });
    app.querySelector(".gx-groups").addEventListener("click", (e) => {
      const b = e.target.closest(".gx-grp"); if (!b) return;
      const g = +b.dataset.g, on = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", on); on ? hidden.delete(g) : hidden.add(g);
      gx && gx.setHidden(hidden); pinned = null; showTip(null);
    });
    await show(view, false);
  }

  // ---------- screener ----------
  const cmpSel = new Set();
  const SCREEN_COLS = [
    { key: null, label: '<span class="sr-only">Compare</span>', cell: (r) => `<input type="checkbox" class="cmp-pick" data-cmp="${F.esc(r.ticker)}" ${cmpSel.has(r.ticker) ? "checked" : ""} aria-label="Select ${F.esc(r.ticker)} to compare" title="Select to compare">` },
    { key: null, label: '<span class="sr-only">Watchlist</span>', cell: (r) => starBtn(r.ticker) },
    { key: "ticker", label: "Stock", cell: (r) => `${link(r.ticker)} <span class="co">${F.esc(r.company)}</span>` },
    { key: "quant", label: "Quant", tip: "quant", cls: "r", cell: (r) => quantCell(r.quant) },
    { key: "risk_score", label: "Risk", tip: "risk", cell: (r) => F.risk(r.risk_level, r.risk_score) },
    { key: "signal", label: "Signal", tip: "signal", cell: (r) => F.signal(r.signal, true) },
    { key: "price", label: "Price", cls: "r", cell: (r) => `<span class="num">${F.money(r.price)}</span>` },
    { key: "change_1d", label: "1D", cls: "r", cell: (r) => F.delta(r.change_1d) },
    { key: "change_1m", label: "1M", cls: "r", cell: (r) => F.delta(r.change_1m) },
    { key: "change_ytd", label: "YTD", cls: "r", cell: (r) => F.delta(r.change_ytd) },
    { key: "category", label: "Category", cell: (r) => `<span class="small muted">${F.esc(r.category)}</span>` },
    ...Object.entries(FACTOR_NAMES).map(([k, l]) => ({ key: "g_" + k, label: l[0], title: l, cell: (r) => F.grade(r.grades[k]) })),
    { key: "forward_pe", label: "Fwd P/E", cls: "r", cell: (r) => `<span class="num">${F.ratio(r.forward_pe)}</span>` },
    { key: "revenue_growth", label: "Rev. growth", cls: "r", cell: (r) => F.delta(r.revenue_growth, 0) },
    { key: "projected_growth", label: "Proj. growth", cls: "r", cell: (r) => (F.ok(r.projected_growth) ? `<span class="num">${F.pct(r.projected_growth, 0)}</span>` : '<span class="muted">—</span>') },
    { key: "analyst_upside", label: "Target upside", cls: "r", cell: (r) => F.delta(r.analyst_upside, 0) },
    { key: "market_cap", label: "Mkt cap", cls: "r", cell: (r) => `<span class="num">${F.compact(r.market_cap)}</span>` },
  ];
  const GRADE_ORDER = ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"];

  async function screener(params) {
    setNav("screener");
    const s = await summary();
    // every filter lives in the address, so a screen can be bookmarked, shared or saved by name
    const level = Prefs.riskLevel();
    const fromLevel = !params.has("risk") && !!level && !!Prefs.RISK[level].filter;
    const state = {
      q: params.get("q") || "", cat: params.get("cat") || "", msec: params.get("sector") || "", size: params.get("size") || "",
      risk: params.has("risk") ? (params.get("risk") === "any" ? "" : params.get("risk")) : fromLevel ? Prefs.RISK[level].filter : "",
      signal: params.get("signal") || "", trend: params.get("trend") || "", minQuant: params.get("quant") || "", watch: params.get("watch") === "1",
      sort: params.get("sort") || "quant", dir: params.get("dir") === "1" ? 1 : -1,
    };
    // an old link to a category that is a whole sector on its own picks that sector; a sector's name picks the sector;
    // anything the menu can't show is dropped, so a filter is never applied without being visible
    let badCat = "";
    if (state.cat && !state.cat.startsWith("g:")) {
      const grp = Galaxy.GROUPS.find(([g]) => g.toLowerCase() === state.cat.toLowerCase());
      const [g, cats] = Galaxy.GROUPS[Galaxy.groupOf(state.cat)];
      if (grp) state.cat = "g:" + grp[0];
      else if (cats.length === 1 && cats[0] === state.cat) state.cat = "g:" + g;
      else if (!s.categories.includes(state.cat)) { badCat = state.cat; state.cat = ""; }
    } else if (state.cat && !Galaxy.GROUPS.some(([g]) => "g:" + g === state.cat)) { badCat = state.cat.slice(2); state.cat = ""; }
    const toQuery = () => {
      const q = new URLSearchParams();
      const put = (k, v) => { if (v) q.set(k, v); };
      put("q", state.q); put("cat", state.cat); put("sector", state.msec); put("size", state.size);
      q.set("risk", state.risk || "any");
      put("signal", state.signal); put("trend", state.trend); put("quant", state.minQuant); if (state.watch) q.set("watch", "1");
      if (state.sort !== "quant" || state.dir !== -1) { q.set("sort", state.sort); q.set("dir", String(state.dir)); }
      return q.toString();
    };
    const savedChips = () => {
      const list = Prefs.screens();
      return `<span class="muted small">My screens:</span> ${list.length ? list.map((x) => `<a class="pill" href="#/screener?${F.esc(x.query)}">${F.esc(x.name)}</a>`).join(" ")
        : '<span class="muted small">none yet. Set some filters, then save them.</span>'}`;
    };
    const opts = (vals) => vals.map((v) => `<option value="${F.esc(v)}">${F.esc(v)}</option>`).join("");
    const signals = [...new Set(s.stocks.map((r) => r.signal).filter(Boolean))];
    app.innerHTML = `
      <h1>Stock screener</h1>
      <p class="muted">Filter and sort the full research list. Click a column to sort; ★ adds a stock to your watchlist (saved in this browser).</p>
      ${badCat ? `<p class="notice">This link asked for a sector called "${F.esc(badCat)}", which isn't on the list any more, so every sector is shown.</p>` : ""}
      <div class="card">
        <div class="saved-row" id="saved-row">${savedChips()}</div>
        ${fromLevel ? `<p class="small level-note" id="level-note">Showing ${Prefs.RISK[level].filter === "Low" ? "low-risk" : "low- and medium-risk"} stocks because your risk level is <b>${Prefs.RISK[level].name}</b>.
          <a href="#/settings">Change it</a> or pick "Any risk" below.</p>` : ""}
        <div class="filters">
          <label class="sr-only" for="f-q">Filter by ticker or company</label>
          <input type="search" id="f-q" placeholder="Ticker or company" value="${F.esc(state.q)}">
          <button type="button" class="btn small f-toggle" id="f-toggle" aria-expanded="false" aria-controls="filter-more">Filters</button>
          <div class="filter-more" id="filter-more">
          <label class="sr-only" for="f-cat">Sector</label>
          <select id="f-cat"><option value="">All sectors</option>${Galaxy.GROUPS.map(([g]) => {
            const cats = s.categories.filter((c) => Galaxy.GROUPS[Galaxy.groupOf(c)][0] === g);
            return `<optgroup label="${F.esc(g)}"><option value="g:${F.esc(g)}">All of ${F.esc(g)}</option>${cats.length > 1 ? opts(cats) : ""}</optgroup>`;
          }).join("")}</select>
          <label class="sr-only" for="f-msec">Market sector</label>
          <select id="f-msec" ${state.msec ? "" : "hidden"} title="Standard market sector (as Yahoo Finance and the S&amp;P 500 classify it)"><option value="">Any market sector</option>${[...new Set(s.stocks.map((r) => r.market_sector).filter(Boolean))].sort().map((v) => `<option value="${F.esc(v)}">Market sector: ${F.esc(v)}</option>`).join("")}</select>
          <label class="sr-only" for="f-size">Company size</label>
          <select id="f-size"><option value="">Any size</option>${opts(["Mega", "Large", "Mid", "Small"])}</select>
          <label class="sr-only" for="f-risk">Risk level</label>
          <select id="f-risk"><option value="">Any risk</option><option value="Low">Low risk</option><option value="Low+Medium">Low or medium risk</option><option value="Medium">Medium risk</option><option value="High">High risk</option></select>
          <label class="sr-only" for="f-signal">Timing signal</label>
          <select id="f-signal"><option value="">Any signal</option>${signals.map((v) => `<option value="${F.esc(v)}">${F.esc(F.signalName(v))}</option>`).join("")}</select>
          <label class="sr-only" for="f-trend">Trend</label>
          <select id="f-trend"><option value="">Any trend</option>${[["UP", "Trend up"], ["MIXED", "Trend mixed"], ["DOWN", "Trend down"]].map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>
          <label class="sr-only" for="f-quant">Minimum quant score</label>
          <select id="f-quant"><option value="">Any quant score</option><option value="4">4.0+</option><option value="3.5">3.5+</option><option value="3">3.0+</option></select>
          <label><input type="checkbox" id="f-watch" ${state.watch ? "checked" : ""}> My watchlist only</label>
          <button type="button" class="btn small" id="f-reset">Reset</button>
          <button type="button" class="btn small" id="f-save" aria-expanded="false" aria-controls="save-form">Save this screen</button>
          </div>
          <span class="muted small" id="f-count" style="margin-left:auto" role="status"></span>
        </div>
        <form class="save-form" id="save-form" hidden>
          <label for="save-name">Name this screen</label>
          <input id="save-name" maxlength="40" placeholder="For example: Cheap growth" required>
          <button class="btn primary small" type="submit">Save</button>
          <button class="btn small" type="button" id="save-cancel">Cancel</button>
          <span class="small muted">Saved in this browser. Manage saved screens in <a href="#/settings">Settings</a>.</span>
        </form>
        <div class="table-wrap screen-wrap"><table id="screen">
          <thead><tr>${SCREEN_COLS.map((c) => `<th class="${c.cls || ""} ${c.key ? "sortable" : ""}" data-key="${c.key || ""}" ${c.title ? `title="${c.title}"` : ""}>${c.key
            ? `<button type="button" class="sort"${c.title ? ` aria-label="${c.title}"` : ""}>${c.label}</button>` : c.label}${c.tip ? F.tip(c.tip) : ""}</th>`).join("")}</tr></thead>
          <tbody></tbody></table></div>
      </div>
      <div class="compare-bar" hidden><a class="btn primary" id="cmp-go" href="#/compare">Compare selected (0)</a></div>
      <p class="muted small" style="margin-top:10px">${Live.stamp(s)}. ${Live.basis(s)} Tick up to 4 stocks to compare them. Tap a column name to sort, or ? for what it means. Grades: V = value, G = growth, P = profitability, M = momentum, R = estimate revisions, S = safety. Projected growth is the forecast from the research list (metric varies; see each stock page).</p>`;
    for (const [id, v] of [["f-cat", state.cat], ["f-risk", state.risk], ["f-msec", state.msec], ["f-size", state.size], ["f-signal", state.signal], ["f-trend", state.trend], ["f-quant", state.minQuant]])
      document.getElementById(id).value = v;

    const val = (r, key) => {
      if (key.startsWith("g_")) { const g = r.grades[key.slice(2)]; return g ? GRADE_ORDER.length - GRADE_ORDER.indexOf(g) : null; }
      return r[key];
    };
    const draw = () => {
      const wl = watchlist.get();
      const q = state.q.toLowerCase();
      let rows = s.stocks.filter((r) =>
        (!q || r.ticker.toLowerCase().includes(q) || r.company.toLowerCase().includes(q) || (r.sector || "").toLowerCase().includes(q)) &&
        (!state.cat || (state.cat.startsWith("g:") ? Galaxy.GROUPS[Galaxy.groupOf(r.category)][0] === state.cat.slice(2) : r.category === state.cat)) && (!state.msec || r.market_sector === state.msec) && (!state.size || r.size === state.size) &&
        (!state.risk || state.risk.split("+").includes(r.risk_level)) && (!state.signal || r.signal === state.signal) &&
        (!state.trend || r.trend === state.trend) && (!state.minQuant || (r.quant || 0) >= +state.minQuant) &&
        (!state.watch || wl.has(r.ticker)));
      rows.sort((a, b) => {
        const x = val(a, state.sort), y = val(b, state.sort);
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        return typeof x === "string" ? state.dir * x.localeCompare(y) : state.dir * (x - y);
      });
      document.querySelector("#screen tbody").innerHTML = rows.map((r) => stockRow(r, SCREEN_COLS)).join("")
        || `<tr><td colspan="${SCREEN_COLS.length}" class="muted">No stocks match these filters.${state.q ? ` StockScope researches ${s.stocks.length} companies, so the one you want may not be covered.` : ""}</td></tr>`;
      document.getElementById("f-count").textContent = `${rows.length} of ${s.stocks.length} stocks`;
      const want = "#/screener?" + toQuery();
      if (location.hash !== want && /^#\/screener/.test(location.hash)) history.replaceState(null, "", want);
      if (document.getElementById("cmp-go")) cmpSync();
      document.querySelectorAll("#screen th").forEach((th) => {
        th.classList.toggle("sorted", th.dataset.key === state.sort);
        th.classList.toggle("asc", th.dataset.key === state.sort && state.dir === 1);
        if (th.dataset.key) th.dataset.key === state.sort ? th.setAttribute("aria-sort", state.dir === 1 ? "ascending" : "descending") : th.removeAttribute("aria-sort");
      });
    };
    const bind = (id, key, ev = "change", get = (e) => e.target.value) =>
      document.getElementById(id).addEventListener(ev, (e) => { state[key] = get(e); draw(); });
    bind("f-q", "q", "input"); bind("f-cat", "cat"); bind("f-msec", "msec"); bind("f-size", "size"); bind("f-risk", "risk");
    bind("f-signal", "signal"); bind("f-trend", "trend"); bind("f-quant", "minQuant");
    bind("f-watch", "watch", "change", (e) => e.target.checked);
    document.getElementById("f-risk").addEventListener("change", () => document.getElementById("level-note")?.remove());
    document.getElementById("f-reset").addEventListener("click", () => { location.hash = "#/screener?r=" + Date.now(); });
    const saveForm = document.getElementById("save-form"), saveBtn = document.getElementById("f-save");
    const showSave = (on) => { saveForm.hidden = !on; saveBtn.setAttribute("aria-expanded", on); if (on) document.getElementById("save-name").focus(); else saveBtn.focus(); };
    saveBtn.addEventListener("click", () => showSave(saveForm.hidden));
    document.getElementById("save-cancel").addEventListener("click", () => showSave(false));
    saveForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = document.getElementById("save-name").value;
      if (!Prefs.saveScreen(name, toQuery())) return;
      document.getElementById("saved-row").innerHTML = savedChips();
      document.getElementById("f-count").textContent = `Saved "${name.trim()}"`;
      document.getElementById("save-name").value = "";
      showSave(false);
    });
    // phones: the filters fold behind one button so the results start on the first screen
    const fToggle = document.getElementById("f-toggle"), fMore = document.getElementById("filter-more");
    const activeFilters = () => [...fMore.querySelectorAll("select")].filter((x) => x.value).length + (document.getElementById("f-watch").checked ? 1 : 0);
    const fLabel = () => { const n = activeFilters(); fToggle.textContent = n ? `Filters (${n} on)` : "Filters"; };
    fToggle.addEventListener("click", () => {
      const open = fToggle.getAttribute("aria-expanded") !== "true";
      fToggle.setAttribute("aria-expanded", open); fMore.classList.toggle("open", open);
    });
    fMore.addEventListener("change", fLabel); fLabel();
    const cmpSync = () => {
      const b = document.getElementById("cmp-go");
      b.textContent = cmpSel.size >= 2 ? `Compare ${[...cmpSel].join(", ")}` : `Tick ${2 - cmpSel.size} more to compare`;
      b.href = `#/compare?t=${[...cmpSel].join(",")}`;
      b.classList.toggle("primary", cmpSel.size >= 2);
      b.parentElement.hidden = cmpSel.size === 0;   // nothing ticked: don't cover the page with a hint
      document.querySelectorAll(".cmp-pick").forEach((c) => { c.disabled = !c.checked && cmpSel.size >= 4; });
    };
    document.querySelector("#screen tbody").addEventListener("change", (e) => {
      const c = e.target.closest(".cmp-pick"); if (!c) return;
      c.checked ? cmpSel.add(c.dataset.cmp) : cmpSel.delete(c.dataset.cmp);
      cmpSync();
    });
    document.querySelector("#screen thead").addEventListener("click", (e) => {
      const th = e.target.closest("th.sortable"); if (!th) return;
      const k = th.dataset.key;
      state.dir = state.sort === k ? -state.dir : (["ticker", "category", "signal", "risk_score", "forward_pe"].includes(k) ? 1 : -1);
      state.sort = k; draw();
    });
    document.addEventListener("click", function onStar(e) {
      if (!document.getElementById("screen")) return document.removeEventListener("click", onStar);
      if (state.watch && e.target.closest("[data-star]")) draw();
    });
    draw();
  }

  // ---------- stock page ----------
  /** Last 30 trading days of the timing signal as a strip of cells, plus this stock's recent alerts. */
  function signalStrip(d) {
    const h = d.signal_history || [];
    if (!h.length) return "";
    const sev = (a) => (a.startsWith("BUY") ? "good" : a.startsWith("AVOID") ? "critical" : a.startsWith("HOLD") || a.includes("BREAKING") ? "serious" : "warning");
    let since = h.length - 1;
    while (since > 0 && h[since - 1].action === h[h.length - 1].action) since--;
    const seen = [...new Set(h.map((x) => x.action))];
    const recent = (d.alerts || []).slice(0, 4);
    return `<h3 style="margin-top:16px">Last ${h.length} trading days</h3>
      <div class="sig-strip" role="img" aria-label="Signal history: ${F.esc(h.map((x) => x.action).filter((a, i, arr) => a !== arr[i - 1]).join(", then "))}">
        ${h.map((x) => `<span class="cell c-${sev(x.action)}" title="${F.esc(x.date)}: ${F.esc(x.action)} (RSI ${x.rsi})"></span>`).join("")}</div>
      <div class="range-labels"><span>${Alerts.niceDate(h[0].date)}</span><span>${Alerts.niceDate(h[h.length - 1].date)}</span></div>
      <div class="legend" style="margin-top:6px">${seen.map((a) => F.signal(a, true)).join(" ")}</div>
      <p class="small" style="margin-top:6px">${since === 0 ? `Unchanged for at least ${h.length} trading days.` : `Current signal since ${Alerts.niceDate(h[since].date)} · was ${F.signal(h[since - 1].action, true)}`}</p>
      ${recent.length ? `<ul class="alert-list compact">${recent.map((a) => Alerts.alertRow({ ...a, ticker: d.ticker }, { head: false })).join("")}</ul>
        <p class="small"><a href="#/alerts?scope=all&days=20">All alerts</a></p>` : ""}`;
  }

  /** Analysts' price targets against the current price. */
  function analystBar(f, price) {
    const tgt = [f.analyst_target_low, f.analyst_target_mean, f.analyst_target_high, price].filter(F.ok);
    const lo = Math.min(...tgt), hi = Math.max(...tgt);
    const pos = (v) => ((v - lo) / (hi - lo || 1)) * 100;
    return F.ok(f.analyst_target_mean) ? `
      <div class="legend"><span><span class="key" style="background:var(--text)"></span>Price ${F.money(price)}</span>
        <span><span class="key" style="background:var(--series-1)"></span>Avg target ${F.money(f.analyst_target_mean)}</span>
        <span><span class="key" style="background:var(--text-2)"></span>Low / high target</span></div>
      <div class="range-bar" role="img" aria-label="Analyst price targets from ${F.money(f.analyst_target_low)} to ${F.money(f.analyst_target_high)}">
        <div class="track"></div>
        ${F.ok(f.analyst_target_low) ? `<div class="mark" style="left:${pos(f.analyst_target_low)}%;background:var(--text-2)"></div>` : ""}
        ${F.ok(f.analyst_target_high) ? `<div class="mark" style="left:${pos(f.analyst_target_high)}%;background:var(--text-2)"></div>` : ""}
        <div class="mark" style="left:${pos(f.analyst_target_mean)}%;background:var(--series-1);width:4px"></div>
        <div class="mark" style="left:${pos(price)}%;background:var(--text);width:4px"></div>
      </div>
      <div class="range-labels"><span>${lo === price && lo !== f.analyst_target_low ? "Price" : "Low target"} ${F.money(lo)}</span><span>${hi === price && hi !== f.analyst_target_high ? "Price" : "High target"} ${F.money(hi)}</span></div>
      <p style="margin-top:8px">Average target implies ${F.delta(f.analyst_target_mean / price - 1, 0)} from here · ${f.analyst_count || "?"} analyst${f.analyst_count === 1 ? "" : "s"} ·
        consensus <b>${F.esc((f.analyst_rating || "n/a").replace("_", " "))}</b></p>
      ${f.analyst_count < 3 ? `<p class="small">With so few analysts this isn't a consensus, so it doesn't count toward the grades.</p>` : ""}
      <p class="muted small">Analysts tend to rate more stocks "buy" than "sell", and targets are often wrong at turning points. Watch whether estimates are rising or falling.</p>`
      : '<p class="muted">No analyst coverage reported.</p>';
  }

  /** A stock's data with the latest price in it. */
  const stockData = async (ticker) => {
    const [d, s] = await Promise.all([load(`data/stocks/${encodeURIComponent(ticker)}.json`), summary().catch(() => null)]);
    return Live.stock(d, s);
  };

  function priceLine(d) {
    const q = d.quote, when = q.live_at ? `at ${Live.time(q.live_at)} New York time` : "at the close";
    return `<span class="price">${F.money(q.price)}</span> &nbsp;${F.delta(q.change_1d, 2)} ${F.onDay(q.live_day || q.date)}
      <span class="muted small">${when}. ${q.live_day ? `Grades and signals use the ${F.date(q.date, true)} close. ` : ""}${d.next_earnings ? `Next earnings report ${F.date(d.next_earnings)}` : ""}</span>`;
  }

  async function stock(ticker) {
    setNav("");
    let d;
    try { d = await stockData(ticker); }
    catch (err) {
      if (err.status !== 404) { app.innerHTML = failed(`the ${ticker} page`); return; }
      const s = await summary(), x = (s.extra || []).find((e) => e.ticker === ticker);
      app.innerHTML = x
        ? `<h1 data-title="${F.esc(x.name)} (${F.esc(ticker)})">${F.esc(x.name)} <span class="muted">${F.esc(ticker)}</span></h1>
          ${x.ended ? `<p>${F.esc(x.name)} stopped trading on ${F.date(x.ended)}, at ${F.money(x.price)}. That usually means it was bought or merged.</p><p><a class="btn" href="#/screener">See the ${s.stocks.length} researched stocks</a></p>`
          : `<p><span class="price">${F.money(x.price)}</span> &nbsp;${F.delta(x.change_1d, 2)} ${F.onDay(x.live ? s.price_day : s.as_of)}
            <span class="muted small">${x.live && s.price_at ? `at ${Live.time(s.price_at)} New York time` : "at the close"}</span></p>
          <p>StockScope has prices for ${F.esc(x.name)} but hasn't researched it, so there are no grades, signals or risk score. You can still practice buying it.</p>
          <p><a class="btn primary" href="#/portfolio?buy=${encodeURIComponent(ticker)}">+ Paper trade</a> <a class="btn" href="#/congress?t=${encodeURIComponent(ticker)}">Congress trades in ${F.esc(ticker)}</a>
            <a class="btn" href="#/screener">See the ${s.stocks.length} researched stocks</a></p>`}`
        : `<h1>${F.esc(ticker)}</h1><p>StockScope doesn't cover ${F.esc(ticker)}. It researches ${s.stocks.length} stocks, listed in the screener.</p><p><a class="btn primary" href="#/screener">See every stock</a></p>`;
      return;
    }
    const q = d.quote, f = d.fundamentals, sh = d.sheet, sig = d.signals, rk = d.risk, g = d.grades;
    const price = q.price;

    const factorBars = Object.entries(FACTOR_NAMES).map(([k, l]) => {
      const x = g.factors[k] || {};
      return `<div class="factor-row"><span>${F.term(k, l)}</span><div class="bar-track"><div class="bar-fill" style="width:${x.score ?? 0}%;background:var(--series-1)"></div></div>${F.grade(x.grade)}</div>`;
    }).join("");

    const RISK_LABELS = { volatility: [F.term("volatility", "Volatility"), (v) => F.pct(v, 0, false) + "/yr"], max_drawdown: [F.term("drawdown", "Worst drop (5y)"), (v) => F.pct(v, 0)],
      beta: [F.term("beta", "Beta vs S&amp;P 500"), (v) => F.num(v, 2)], sharpe: [F.term("sharpe", "Sharpe ratio"), (v) => F.num(v, 2)], debt_to_equity: [F.term("debt", "Debt / equity"), (v) => F.num(v, 2)],
      pe_ratio: [F.term("pe", "P/E"), (v) => F.num(v, 1)], profit_margin: [F.term("margin", "Profit margin"), (v) => F.pct(v, 0)], revenue_growth: ["Revenue growth", (v) => F.pct(v, 0)] };
    const riskRows = Object.entries(RISK_LABELS).map(([k, [l, fmt]]) => {
      const p = rk.points[k], v = rk.values[k];
      if (!F.ok(p)) return "";
      const color = p <= 3.5 ? "var(--good)" : p <= 6 ? "var(--warning)" : "var(--critical)";
      return `<div class="factor-row${k === "beta" || k === "sharpe" ? " adv" : ""}" style="grid-template-columns:140px 1fr 70px"><span>${l}</span>
        <div class="bar-track" title="${p.toFixed(1)} of 10 risk points"><div class="bar-fill" style="width:${p * 10}%;background:${color}"></div></div>
        <span class="num small r" style="text-align:right">${fmt(v)}</span></div>`;
    }).join("");

    const hold = d.backtest && d.backtest[0];
    const btRows = (d.backtest || []).map((r) => `<tr><td>${F.esc(r.name)}</td><td class="r">${F.delta(r.annual_return)}</td>
      <td class="r num">${F.pct(r.max_drawdown, 0)}</td><td class="r num" title="In the market ${F.pct(r.time_in_market, 0, false)} of the time">${r.trades}</td></tr>`).join("");
    let btNote = "";
    if (hold) {
      const best = d.backtest.reduce((a, b) => (b.annual_return > a.annual_return ? b : a));
      const safest = d.backtest.reduce((a, b) => (b.max_drawdown > a.max_drawdown ? b : a));
      btNote = best === hold ? "Buy &amp; hold beat every timing strategy on return." : `"${F.esc(best.name)}" beat buy &amp; hold on return.`;
      if (safest !== hold) btNote += ` "${F.esc(safest.name)}" had the smallest worst drop (${F.pct(safest.max_drawdown, 0)} vs ${F.pct(hold.max_drawdown, 0)}).`;
    }

    const ins = d.insiders;
    const insiderHtml = `<p>${ins.buys} open-market buy${ins.buys === 1 ? "" : "s"} (${F.compact(ins.buy_value)}) and ${ins.sells} sale${ins.sells === 1 ? "" : "s"} (${F.compact(ins.sell_value)}) in the last 6 months.</p>
      <p class="muted small">${ins.buys && ins.buy_value > 1e6 ? "Insiders spending their own money is one of the more meaningful signals." : ins.sells && !ins.buys ? "Only selling. Common for executives paid in stock, so on its own it's a weak signal." : ""}</p>
      ${ins.recent.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Insider</th><th>Type</th><th class="r">Value</th></tr></thead><tbody>
        ${ins.recent.map((t) => `<tr><td class="num">${F.date(t.date)}</td><td>${F.esc(t.insider)}<div class="muted small">${F.esc(t.position)}</div></td>
          <td><span class="${t.kind === "Buy" ? "up" : "down"}">${t.kind === "Buy" ? "▲ Buy" : "▼ Sell"}</span></td><td class="r num">${F.compact(t.value)}</td></tr>`).join("")}
      </tbody></table></div>` : ""}`;

    const fundsHtml = d.famous_funds.length ? `<ul class="mini-list">${d.famous_funds.map((h) => `<li><span><b>${F.esc(h.name)}</b> <span class="muted small">${F.esc(h.who)}</span>
        ${h.change ? `<span class="pill">${F.esc(h.change)} last qtr</span>` : ""}</span>
        <span class="num small">${F.compact(h.value)} · ${F.pct(h.weight, 1, false)} of fund</span></li>`).join("")}</ul>
        <p class="muted small" style="margin-top:8px">From each fund's latest 13F (quarter ending ${F.date(d.famous_funds[0].period)}). Filed up to 45 days after the quarter, so it's what they held, not what they're doing today.</p>`
      : '<p class="muted">None of the 13 tracked funds reported a position in their latest 13F.</p>';

    const kv = (pairs) => `<dl class="kv">${pairs.map(([k, v, cls]) => `<div${cls ? ` class="${cls}"` : ""}><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
    const beg = (t) => `<p class="beg small">${t}</p>`;   // shown only in Beginner mode (Settings)
    const estimatesHtml = F.ok(f.eps_estimate) ? `<div class="adv">
      <h3 style="margin-top:16px">Are estimates rising?</h3>
      ${kv([[F.term("eps", `EPS estimate, ${F.esc(f.eps_period)}`), f.eps_estimate < 0 ? `-${F.money(-f.eps_estimate)} <span class="muted small">(a loss)</span>` : F.money(f.eps_estimate)], ["Change, last 30 days", F.delta(f.eps_rev_30d, 1)],
        ["Change, last 90 days", F.delta(f.eps_rev_90d, 1)],
        ["Analysts, last 30 days", F.ok(f.eps_up_30d) ? `<span class="up">${f.eps_up_30d} raised</span> · <span class="down">${f.eps_down_30d} cut</span>` : "—"]])}
      <p class="muted small">${f.eps_rev_90d > 0.02 ? "Analysts have been raising their profit forecasts." : f.eps_rev_90d < -0.02 ? "Analysts have been cutting their profit forecasts." : "Profit forecasts have barely moved."}
        Big funds watch this closely: stocks tend to follow the direction of estimate changes.</p></div>` : "";
    const shortHtml = F.ok(f.short_pct_float) ? `<div class="adv">
      <h3 style="margin-top:16px">Short interest ${F.tip("short")}</h3>
      ${kv([["Share of float sold short", F.pct(f.short_pct_float, 1, false)], [F.term("cover", "Days to cover"), F.num(f.short_ratio, 1)],
        ["Change vs prior month", F.pct(f.short_change, 0)], ["As of", F.date(f.short_date)]])}
      <p class="muted small">${f.short_pct_float >= 0.15 ? "Heavily shorted: many investors are betting it falls. That adds risk, and good news can force a sharp \"short squeeze\" rally." : f.short_pct_float >= 0.05 ? "Moderately shorted." : "Few investors are betting against it."}
        Exchange data, published twice a month.</p></div>` : "";


    const v = window.Verdict.fromStock(d);
    const peersNote = g.peer_group ? `Grades compare it with the ${g.peers - 1} other stocks on the list in the ${F.esc(g.peer_group)} market sector.` : `Grades compare it with the rest of the list.`;
    const style = Prefs.riskLevel();
    const riskWarn = style && rk.level && !Prefs.riskFits(rk.level, style)
      ? `<p class="verdict-warn"><span aria-hidden="true">⚠</span> This is a ${F.esc(rk.level.toLowerCase())}-risk stock, above the <b>${Prefs.RISK[style].name}</b> level you picked.
          <a href="#/settings">Change your risk level</a></p>` : "";
    const verdictHtml = `
      <section class="verdict" aria-labelledby="verdict-h">
        <h2 class="sr-only" id="verdict-h">Summary</h2>
        <p class="verdict-head">${F.esc(v.headline)}</p>
        ${v.detail ? `<p class="verdict-detail">${F.esc(v.detail)}</p>` : ""}
        ${riskWarn}
        <p class="verdict-note">${peersNote} A summary of the numbers below, not a recommendation.</p>
      </section>`;

    app.innerHTML = `
      <div class="stock-head">
        <div>
          <div class="muted small"><a href="#/screener?cat=${encodeURIComponent(sh.category)}">${F.esc(sh.category)}</a> · ${F.esc(sh.sector)} · ${F.esc(sh.size)} cap</div>
          <h1 data-title="${F.esc(d.profile.name)} (${F.esc(d.ticker)})">${starBtn(d.ticker)} ${F.esc(d.profile.name)} <span class="muted">${F.esc(d.ticker)}</span>
            <a class="btn" href="#/portfolio?buy=${encodeURIComponent(d.ticker)}">+ Paper trade</a>
            <a class="btn" href="#/compare?t=${encodeURIComponent(d.ticker)}">Compare</a></h1>
          <div id="stock-price">${priceLine(d)}</div>
        </div>
        <div class="returns">
          ${[["1 month", q.change_1m], [F.term("ytd", "YTD"), q.change_ytd], ["1 year", q.change_1y], ["5 years", q.change_5y]].map(([l, v]) =>
            `<div class="tile"><span class="label">${l}</span><span class="delta">${F.delta(v, 0)}</span></div>`).join("")}
        </div>
      </div>

      ${verdictHtml}

      <div class="grid cols-3">
        <div class="card span-2">
          <div class="chart-controls">
            <div class="legend" id="svg-legend" style="margin:0">
              <span><span class="key" style="background:var(--series-1)"></span>Price</span>
              <span><span class="key" style="background:var(--series-2)"></span>50-day average</span>
              <span><span class="key" style="background:var(--series-3)"></span>200-day average</span>
            </div>
            <div class="seg" id="range">${["3M", "6M", "1Y", "3Y", "5Y"].map((r) => `<button data-r="${r}" class="${r === "1Y" ? "on" : ""}">${r}</button>`).join("")}</div>
          </div>
          <div id="price-chart"></div>
        </div>
        <div class="card">
          <h2>Quant rating ${F.tip("quant")}</h2>
          ${quantBlock(g)}
          ${beg("A score from 1 to 5 built from six grades. 3.5 or more means it rates better than most stocks it's compared with.")}
          <div style="display:flex;justify-content:center;margin:8px 0">${Charts.radar(g.factors, 250)}</div>
          ${factorBars}
          <p class="muted small" style="margin-top:8px">${g.peer_group
            ? `Graded against the other ${g.peers - 1} stocks on the list in the <b>${F.esc(g.peer_group)}</b> market sector, the way Seeking Alpha grades within a sector.`
            : `Graded against all ${g.out_of - 1} other stocks on the list: fewer than 8 ${F.esc(d.profile.yahoo_sector || "same-sector")} stocks to grade it against its own sector.`}
            <a href="#/method">How grades work</a></p>
        </div>
      </div>

      <div class="grid cols-3" style="margin-top:16px">
        <div class="card">
          <h2>Timing signal ${F.tip("signal")}</h2>
          ${beg("This is about timing, not quality: it says whether the price trend looks healthy right now. A great company can still be in a downtrend.")}
          ${sig ? `<div class="signal-box"><div class="action">${F.signal(sig.action)}</div><div class="muted small" style="margin-top:4px">${F.esc(window.Alerts ? Alerts.plain(sig.reason) : sig.reason)}</div></div>
            ${kv([[F.term("trend", "Trend"), F.trend(sig.trend)], [F.term("rsi", "RSI (14-day)"), `${F.num(sig.rsi, 0)} <span class="muted small">${sig.rsi >= 70 ? "overbought" : sig.rsi <= 30 ? "oversold" : "neutral"}</span>`, "adv"],
              [F.term("sma", "50-day avg"), F.money(sig.sma50), "adv"], [F.term("sma", "200-day avg"), F.money(sig.sma200), "adv"], ["From 52-wk high", F.pct(-sig.pct_below_high, 0)],
              [F.term("stop", "Stop-loss idea"), `${F.money(sig.stop_loss)} <span class="muted small">(-${F.pct(sig.stop_pct, 0, false)})</span>`]])}
            ${sig.add_below ? `<p class="small" style="margin-top:10px">Better entry: pullbacks toward the 50-day average (~${F.money(sig.add_below)}).</p>` : ""}
            <p class="muted small" style="margin-top:10px">Stop sized to this stock's volatility (about 2 monthly standard deviations).</p>
            ${signalStrip(d)}`
            : '<p class="muted">Needs at least 10 months of price history.</p>'}
        </div>
        <div class="card">
          <h2>Risk score ${F.tip("risk")}</h2>
          <p>${F.risk(rk.level, rk.score)} <span class="muted small">out of 10</span></p>
          ${beg("Higher means bigger price swings and more ways to lose money. Above 6 counts as high risk: these can fall by half in a bad year.")}
          <p class="small">Fits a risk tolerance of:
            ${["low", "medium", "high"].map((t) => `<span class="pill">${rk.fits[t] ? "✓" : "✗"} ${t}</span>`).join(" ")}</p>
          ${riskRows}
          ${rk.flags.length ? `<ul class="small" style="padding-left:18px;margin:10px 0 0">${rk.flags.map((x) => `<li>${F.esc(x)}</li>`).join("")}</ul>` : ""}
        </div>
        <div class="card adv">
          <h2>Would timing have helped? ${F.tip("backtest")}</h2>
          <p class="card-sub">Backtest over ~${d.backtest_years ?? "?"} years: hold the stock only when each rule says so (cash earns 0%).</p>
          ${d.backtest ? `<div class="table-wrap"><table class="bt"><thead><tr><th>Strategy</th><th class="r">Per year</th><th class="r">Worst drop</th><th class="r">Trades</th></tr></thead>
            <tbody>${btRows}</tbody></table></div><p class="small" style="margin-top:8px">${btNote}</p>` : '<p class="muted">Not enough history.</p>'}
        </div>
      </div>

      <div class="grid cols-3" style="margin-top:16px">
        <div class="card span-2">
          <h2>Why it's on the list</h2>
          <dl class="thesis">
            <dt>Growth driver</dt><dd>${F.esc(sh.driver)}</dd>
            <dt>Forecast</dt><dd>${F.ok(sh.projected_growth) ? `<b>${F.pct(sh.projected_growth, 0)}</b> · ${F.esc(sh.metric)} · ${F.esc(sh.forecast_period)}. ` : ""}${F.esc(sh.thesis)}</dd>
            <dt>Main risk</dt><dd>${F.esc(sh.main_risk)}</dd>
            <dt>Source</dt><dd>${F.esc(sh.source)} (${F.esc(sh.source_date)})</dd>
          </dl>
          <h3 style="margin-top:16px">Key numbers</h3>
          ${kv([[F.term("cap", "Market cap"), F.compact(f.market_cap)], [F.term("pe", "P/E (trailing)"), F.ratio(f.trailing_pe), "adv"], [F.term("pe", "P/E (forward)"), F.ratio(f.forward_pe)], [F.term("peg", "PEG"), F.num(f.peg, 2), "adv"],
            [F.term("ps", "Price / sales"), F.ratio(f.price_to_sales)], [F.term("ev", "EV / EBITDA"), F.ratio(f.ev_to_ebitda), "adv"], ["Revenue growth", F.delta(f.revenue_growth, 0)], ["Earnings growth", F.delta(f.earnings_growth, 0)],
            [F.term("margin", "Gross margin"), F.pct(f.gross_margin, 0, false)], [F.term("margin", "Operating margin"), F.pct(f.operating_margin, 0)], [F.term("margin", "Profit margin"), F.pct(f.profit_margin, 0)], [F.term("roe", "Return on equity"), F.pct(f.roe, 0)],
            [F.term("fcf", "Free cash flow"), F.compact(f.fcf), "adv"], [F.term("debt", "Debt / equity"), F.num(f.debt_to_equity, 2)], [F.term("current", "Current ratio"), F.num(f.current_ratio, 2), "adv"], ["Dividend yield", F.pct(f.dividend_yield, 2, false)],
            ["52-wk range", `${F.money(f.fifty_two_week_low)} – ${F.money(f.fifty_two_week_high)}`], [F.term("beta", "Beta"), F.num(rk.values.beta, 2), "adv"]])}
        </div>
        <div class="card"><h2>Analyst price targets ${F.tip("target")}</h2><div id="stock-targets">${analystBar(f, price)}</div>${estimatesHtml}${shortHtml}</div>
      </div>

      <div class="grid cols-2" style="margin-top:16px">
        <div class="card"><h2>Insider trades ${F.tip("insider")}</h2>${insiderHtml}</div>
        <div class="card"><h2>Congress trades ${F.tip("congress")}</h2><div id="congress-card"><p class="muted small">Loading…</p></div></div>
        <div class="card adv"><h2>Famous funds holding it ${F.tip("f13")}</h2>${fundsHtml}</div>
        <div class="card">
          <h2>Before you buy: checklist</h2>
          <p class="card-sub">From the beginner's investing guide. Ticks are saved in this browser.</p>
          <ul class="checklist" id="checklist"></ul>
        </div>
      </div>

      ${d.profile.summary ? `<div class="card" style="margin-top:16px"><h2>About ${F.esc(d.profile.name)}</h2>
        <p class="muted small">${F.esc(d.profile.industry || "")}${d.profile.country ? " · " + F.esc(d.profile.country) : ""}${d.profile.employees ? " · " + d.profile.employees.toLocaleString() + " employees" : ""}
        ${d.profile.website ? ` · <a href="${F.esc(d.profile.website)}" target="_blank" rel="noopener">${F.esc(d.profile.website.replace(/^https?:\/\//, ""))}</a>` : ""}</p>
        <p>${F.esc(d.profile.summary)}${d.profile.summary.length >= 1200 ? "…" : ""}</p>
        <p class="small"><a href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(d.ticker)}&type=10-K" target="_blank" rel="noopener">Read the latest 10-K risk factors on SEC EDGAR</a></p></div>` : ""}
      <p class="muted small" style="margin-top:12px">Data updated ${F.date(d.updated)}.</p>`;

    // price chart with range buttons
    const dates = d.history.dates, close = d.history.close;
    const s50 = Charts.sma(close, 50, d.sma_seed.slice(-49)), s200 = Charts.sma(close, 200, d.sma_seed);
    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const pro = window.PriceChart && window.PriceChart.render(document.getElementById("price-chart"), d, sig);
    if (pro) document.getElementById("svg-legend").hidden = true;   // the interactive chart shows its own legend
    const draw = pro ? (range) => window.PriceChart.setRange(range) : (range) => {
      const days = { "3M": 63, "6M": 126, "1Y": 252, "3Y": 756, "5Y": 1260 }[range];
      const i0 = Math.max(0, dates.length - days);
      Charts.lineChart(document.getElementById("price-chart"), dates.slice(i0), [
        { name: "Price", values: close.slice(i0), color: css("--series-1"), area: true },
        { name: "50-day", values: s50.slice(i0), color: css("--series-2") },
        { name: "200-day", values: s200.slice(i0), color: css("--series-3") },
      ], { height: 430, label: `${d.ticker} price, ${range}`, refs: sig ? [{ value: sig.stop_loss, label: `Stop-loss idea ${F.money(sig.stop_loss)}` }] : [] });
    };
    if (!pro) draw("1Y");
    document.getElementById("range").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      document.querySelectorAll("#range button").forEach((x) => x.classList.toggle("on", x === b));
      draw(b.dataset.r);
    });

    window.congressCard(document.getElementById("congress-card"), d.ticker);

    // checklist (per stock, saved locally)
    const items = ["I can explain in two sentences what the company does and how it makes money.",
      "Revenue and earnings have grown over the past 3-5 years, or I understand why not.",
      "I've compared its P/E, forward P/E and margins with at least two competitors.",
      "I've read the risk factors in its latest 10-K.",
      "I know whether its industry is cyclical and where it might be in the cycle.",
      "The position is under 5% of my portfolio.",
      "I'd hold it for 3+ years, even if it fell 40%."];
    const ck = `stockscope.check.${d.ticker}`;
    const done = new Set(JSON.parse(localStorage.getItem(ck) || "[]"));
    const ul = document.getElementById("checklist");
    ul.innerHTML = items.map((t, i) => `<li><input type="checkbox" id="ck${i}" data-i="${i}" ${done.has(i) ? "checked" : ""}><label for="ck${i}">${t}</label></li>`).join("");
    ul.addEventListener("change", (e) => {
      const i = +e.target.dataset.i; e.target.checked ? done.add(i) : done.delete(i);
      localStorage.setItem(ck, JSON.stringify([...done]));
    });
  }

  // ---------- superinvestors ----------
  async function investorsPage() {
    setNav("investors");
    let data;
    try { data = await load("data/funds.json"); }
    catch { app.innerHTML = failed("the superinvestors' holdings"); return; }
    const tk = (h) => (h.ticker ? link(h.ticker) : "");
    // SEC filings shorten names ("Bank Of Amer Corp"): use our name for stocks on the list, tidy the rest
    const known = Object.fromEntries((await summary()).stocks.map((r) => [r.ticker, r.company]));
    const ABBR = { amer: "America", techn: "Technologies", tech: "Technology", hldgs: "Holdings", hldg: "Holding", intl: "International", grp: "Group",
      svcs: "Services", corp: "Corp.", inc: "Inc.", co: "Co.", ltd: "Ltd.", of: "of", and: "and", the: "the", plc: "plc", com: ".com" };
    const nm = (h) => F.esc(known[h.ticker] || String(h.name || "").toLowerCase().split(/\s+/).map((w, i) =>
      ABBR[w] && !(i === 0 && /^(of|and|the)$/.test(w)) ? ABBR[w] : w.charAt(0).toUpperCase() + w.slice(1)).join(" ").replace(/ \.com/, ".com"));
    const KIND = { NEW: ["up", "▲ New"], ADDED: ["up", "▲ Added"], TRIMMED: ["down", "▼ Trimmed"], "SOLD OUT": ["down", "▼ Sold out"] };
    const funds = [...data.funds].sort((a, b) => (a.stale - b.stale) || (b.total_value - a.total_value));
    app.innerHTML = `
      <h1>What the superinvestors own</h1>
      <p class="muted" style="max-width:800px">Holdings of ${data.funds.length} well-known funds from their quarterly SEC 13F filings. 13F filings arrive up to 45 days after each
        quarter, cover only US-listed stocks, and don't show short positions, so this is a delayed snapshot, not live trades. Copying them means buying after the professionals already have.
        Tickers link to stocks on our research list.</p>
      <div class="grid cols-3">
        <div class="card">
          <h2>Most widely held</h2>
          <p class="card-sub">Stocks that make up at least 1% of the portfolio at several funds (current filers only). Smaller positions don't count here, so totals are lower than on the Market page.</p>
          <ul class="mini-list">${data.popular.slice(0, 15).map((p) => `<li><span>${tk(p)} <span class="small">${nm(p)}</span></span>
            <span class="small muted" title="${F.esc(p.funds.join(", "))}">${p.count} funds</span></li>`).join("")}</ul>
        </div>
        <div class="card span-2">
          <h2>Funds tracked</h2>
          <div class="table-wrap"><table><thead><tr><th>Fund</th><th>Manager</th><th class="r">Portfolio</th><th class="r">Positions</th><th>Latest quarter</th></tr></thead>
            <tbody>${funds.map((x) => `<tr><td><a href="#/investors?fund=${x.key}">${F.esc(x.name)}</a></td><td class="muted">${F.esc(x.who)}</td>
              <td class="r num">${F.compact(x.total_value)}</td><td class="r num">${x.positions.toLocaleString()}</td>
              <td class="num">${F.date(x.period)} ${x.stale ? '<span class="pill" title="No new 13F in over 200 days">stale</span>' : ""}</td></tr>`).join("")}</tbody></table></div>
        </div>
      </div>
      <div class="grid cols-2" style="margin-top:16px">
        ${funds.map((x) => `<div class="card fund-card" id="fund-${x.key}">
          <h2>${F.esc(x.name)} <span class="muted small">${F.esc(x.who)}</span></h2>
          <p class="card-sub">Quarter ending ${F.date(x.period)} · ${F.compact(x.total_value)} in ${x.positions.toLocaleString()} stocks
            ${x.stale ? " · <b>this is their latest 13F and it's old; the fund may have stopped filing</b>" : ""}</p>
          <div class="grid cols-2" style="gap:12px">
            <div><h3>Top positions</h3><table><tbody>${x.top.slice(0, 10).map((h) => `<tr>
              <td style="white-space:normal">${tk(h)} <span class="small">${nm(h)}</span></td><td class="r num small">${F.pct(h.weight, 1, false)}</td></tr>`).join("")}</tbody></table></div>
            <div><h3>Changes since ${F.date(x.previous_period)}</h3>
              ${x.changes.length ? `<table><tbody>${x.changes.slice(0, 10).map((c) => `<tr><td style="white-space:normal">${tk(c)} <span class="small">${nm(c)}</span></td>
                <td class="small"><span class="${KIND[c.kind][0]}">${KIND[c.kind][1]}</span>${F.ok(c.pct_change) ? ` <span class="num">${F.pct(c.pct_change, 0)}</span>` : ""}</td></tr>`).join("")}</tbody></table>
                ${x.changes_total > 10 ? `<p class="muted small">…and ${x.changes_total - 10} more</p>` : ""}` : '<p class="muted small">No position changed by 10% or more.</p>'}</div>
          </div></div>`).join("")}
      </div>`;
  }

  // ---------- settings ----------
  function settingsPage(params) {
    setNav("settings");
    const radios = (name, opts, cur) => opts.map(([v, label, note]) => `<label class="opt"><input type="radio" name="${name}" value="${v}" ${cur === v ? "checked" : ""}>
      <span><b>${label}</b>${note ? `<span class="muted small">${note}</span>` : ""}</span></label>`).join("");
    const box = (name, value, label, note, on) => `<label class="opt"><input type="checkbox" name="${name}" value="${value}" ${on ? "checked" : ""}>
      <span><b>${label}</b>${note ? `<span class="muted small">${note}</span>` : ""}</span></label>`;
    const sectors = Prefs.sectors();
    const theme = localStorage.getItem("stockscope.theme") || "";
    const chart = localStorage.getItem("stockscope.chart.type") || "candles";
    const mine = Prefs.describe(Object.fromEntries(Prefs.ownKeys().map((k) => [k, localStorage.getItem(k)])));
    const colorOptions = () => { const all = Prefs.colorChoices(), now = Prefs.colorMode(); return radios("colors", all, all.some(([v]) => v === now) ? now : "standard"); };
    app.innerHTML = `
      <h1>Settings</h1>
      <p class="muted">Saved only in this browser. Nothing here is sent anywhere, and there's no account to sign in to.</p>
      <nav class="set-jump" aria-label="Settings sections"><a href="#/settings?s=you">About you</a><a href="#/settings?s=look">Look and feel</a><a href="#/settings?s=home">Home and screens</a><a href="#/settings?s=data">Your data</a></nav>
      <h2 class="set-group" id="set-you-group">About you</h2>
      <div class="settings">
        <section class="card" aria-labelledby="set-risk">
          <h3 id="set-risk">My risk level</h3>
          <p class="card-sub">Sets the picks on Home and the screener's starting filter, and adds a warning to stock pages riskier than your level.</p>
          <fieldset><legend class="sr-only">Risk level</legend>
            ${radios("risk", [["", "Not set", "Show every stock and no warnings."], ...["steady", "balanced", "aggressive"].map((k) => [k, Prefs.RISK[k].name, Prefs.RISK[k].blurb])], Prefs.riskLevel())}
          </fieldset>
        </section>

        <section class="card" aria-labelledby="set-level">
          <h3 id="set-level">How much detail</h3>
          <p class="card-sub">Changes what stock pages show; Pro also tightens tables and cards everywhere. Nothing is lost: switch back any time.</p>
          <fieldset><legend class="sr-only">Detail level</legend>
            ${radios("level", Object.entries(Prefs.LEVELS).map(([k, x]) => [k, x.name, x.note]), Prefs.level())}
          </fieldset>
        </section>

        <section class="card" aria-labelledby="set-sectors">
          <h3 id="set-sectors">Sectors you care about</h3>
          <p class="card-sub">Home's picks and the Galaxy start with only these, and Alerts gets a "My sectors" filter. Tick none (or all) to see everything.</p>
          <fieldset><legend class="sr-only">Sectors</legend>
            ${Galaxy.GROUPS.map(([name, cats], i) => box("sector", i, name, cats.length > 1 ? cats.join(", ") : "", sectors.includes(i))).join("")}
          </fieldset>
        </section>

        <section class="card" aria-labelledby="set-alerts">
          <h3 id="set-alerts">Alerts I want</h3>
          <p class="card-sub">Unticked types are left out of "For you", the count next to Alerts, and the alert feed's starting filter.</p>
          <fieldset><legend class="sr-only">Alert types</legend>
            ${Object.entries(Prefs.ALERT_CHOICES).map(([k, l]) => box("alert", k, l, "", Prefs.alertOn(k))).join("")}
          </fieldset>
        </section>
      </div>
      <h2 class="set-group" id="set-look-group">Look and feel</h2>
      <div class="settings">
        <section class="card" aria-labelledby="set-look">
          <h3 id="set-look">Look</h3>
          <fieldset><legend>Style</legend>
            ${radios("look", Object.entries(Prefs.LOOKS).map(([k, x]) => [k, x.name, x.note]), Prefs.look())}
          </fieldset>
          <fieldset ${Prefs.look() !== "aurora" ? "hidden" : ""} id="accent-set"><legend>Glow color</legend>
            <div class="accent-pick">${Object.entries(Prefs.ACCENTS).map(([k, l]) => `<label class="accent-opt" data-a="${k}"><input type="radio" name="accent" value="${k}" ${Prefs.accent() === k ? "checked" : ""}>
              <i aria-hidden="true"></i><span>${l}</span></label>`).join("")}</div>
          </fieldset>
          <fieldset ${Prefs.look() === "aurora" ? "hidden" : ""} id="theme-set"><legend>Theme</legend>
            ${radios("theme", [["", "Match my device"], ["light", "Light"], ["dark", "Dark"]], theme)}
          </fieldset>
          <fieldset><legend>Colors for gains and losses</legend>
            <div id="colors-set">${colorOptions()}</div>
            <p class="small" id="color-sample">Example: ${F.delta(0.024)} &nbsp; ${F.delta(-0.018)}</p>
          </fieldset>
          <fieldset><legend>Price chart style</legend>
            ${radios("chart", [["candles", "Candles", "Open, high, low and close for each day or week."], ["line", "Line", "Just the closing price. Simpler to read."]], chart)}
          </fieldset>
          <fieldset><legend>Text size</legend>
            ${radios("text", Object.entries(Prefs.TEXT_SIZES).map(([k, l]) => [k, l]), Prefs.textSize())}
          </fieldset>
          <fieldset><legend>Motion</legend>
            ${box("calm", "1", "Calm mode", "Nothing moves on its own: the 3D view doesn't spin, and the Aurora look loses its glow.", Prefs.calm())}
          </fieldset>
        </section>

        <section class="card" aria-labelledby="set-privacy">
          <h3 id="set-privacy">Privacy</h3>
          <fieldset><legend class="sr-only">Privacy</legend>
            ${box("privacy", "1", "Hide dollar amounts", "Blurs values, cash and share counts in the paper portfolio, for screenshots or using it in public. Percentages still show. Point at or tap a blurred amount to peek.", Prefs.privacy())}
          </fieldset>
        </section>
      </div>
      <h2 class="set-group" id="set-home-group">Home and screens</h2>
      <div class="settings">
        <section class="card" aria-labelledby="set-home" id="home-settings">
          <h3 id="set-home">Home and start page</h3>
          <p class="card-sub">The day's headline and chart always come first. Choose what else Home shows, and in what order. "Best rated" sits beside the headline on wide screens and below it on phones.</p>
          <ul class="home-order" id="home-order" aria-label="Home sections"></ul>
          <p class="small" id="home-order-status" role="status"></p>
          <fieldset><legend>Open the site on</legend>
            <div class="start-pick">${radios("start", Object.entries(Prefs.START_PAGES).map(([k, l]) => [k, l]), Prefs.startPage())}</div>
            <p class="small muted">Used when you open the site's main address. Links to a page still open that page.</p>
          </fieldset>
        </section>

        <section class="card" aria-labelledby="set-screens">
          <h3 id="set-screens">Saved screens</h3>
          <div id="screens-list"></div>
          <p class="small muted">To save a screen, set filters in the <a href="#/screener">screener</a> and choose "Save this screen".</p>
        </section>
      </div>
      <h2 class="set-group" id="set-data-group">Your data</h2>
      <div class="settings">
        ${window.Stats && Stats.configured() ? `<section class="card" aria-labelledby="set-count">
          <h3 id="set-count">Page-view counts</h3>
          <p class="card-sub">StockScope counts page views with GoatCounter: no cookies and no personal details. <a href="#/about?s=privacy">More about privacy</a></p>
          <p id="count-pref"></p>
        </section>` : ""}

        <section class="card" aria-labelledby="set-backup">
          <h3 id="set-backup">Back up or move to another device</h3>
          <p class="card-sub">Everything lives in this browser: ${F.esc(mine)}. Save it to a file, then restore that file in another browser or on your phone.</p>
          <div class="row-actions">
            <button type="button" class="btn primary" id="backup-save">Download a backup</button>
            <label class="btn" for="backup-file">Restore from a backup</label>
            <input type="file" id="backup-file" accept=".json,application/json" class="sr-only">
          </div>
          <div id="backup-confirm" class="confirm" hidden></div>
          <p class="small" id="backup-status" role="status"></p>
        </section>

        <section class="card" aria-labelledby="set-clear">
          <h3 id="set-clear">Start over</h3>
          <p class="card-sub">Deletes your watchlist, paper portfolios, saved screens, checklists and settings from this browser.</p>
          <button type="button" class="btn danger" id="clear-all">Delete my StockScope data</button>
          <div id="clear-confirm" class="confirm" hidden>
            <p><b>Delete everything StockScope saved in this browser?</b> This can't be undone. Download a backup first if you might want it back.</p>
            <button type="button" class="btn danger" id="clear-yes">Yes, delete it</button> <button type="button" class="btn" id="clear-no">Cancel</button>
          </div>
        </section>
      </div>`;

    const on = (name, fn) => app.querySelectorAll(`input[name="${name}"]`).forEach((i) => i.addEventListener("change", () => fn(i.value)));
    on("risk", (v) => Prefs.setRiskLevel(v));
    on("theme", (v) => setTheme(v));
    const bindColors = () => on("colors", (v) => Prefs.setColorMode(v));
    bindColors();
    on("look", (v) => {
      Prefs.setLook(v);
      if (v !== "aurora") setTheme(localStorage.getItem("stockscope.theme") || "");
      document.getElementById("theme-set").hidden = v === "aurora"; document.getElementById("accent-set").hidden = v !== "aurora";
      document.getElementById("colors-set").innerHTML = colorOptions(); bindColors();
    });
    on("accent", (v) => Prefs.setAccent(v));
    on("text", (v) => Prefs.setTextSize(v));
    on("level", (v) => Prefs.setLevel(v));
    on("start", (v) => Prefs.setStartPage(v));
    const checked = (name) => [...app.querySelectorAll(`input[name="${name}"]`)].filter((i) => i.checked).map((i) => i.value);
    app.querySelectorAll('input[name="calm"]').forEach((i) => i.addEventListener("change", () => Prefs.setCalm(i.checked)));
    app.querySelectorAll('input[name="privacy"]').forEach((i) => i.addEventListener("change", () => Prefs.setPrivacy(i.checked)));
    app.querySelectorAll('input[name="sector"]').forEach((i) => i.addEventListener("change", () => Prefs.setSectors(checked("sector").map(Number))));
    app.querySelectorAll('input[name="alert"]').forEach((i) => i.addEventListener("change", () => { Prefs.setAlertOn(i.value, i.checked); window.Alerts.badge(); }));

    // Home sections: a show/hide box and move up / down buttons for each
    const drawHome = (focusSel) => {
      const { order, off } = Prefs.homeLayout();
      document.getElementById("home-order").innerHTML = order.map((k, i) => `<li>
        <label class="opt"><input type="checkbox" data-home="${k}" ${off.has(k) ? "" : "checked"}><span><b>${F.esc(Prefs.HOME_SECTIONS[k])}</b></span></label>
        <span class="home-move">
          <button type="button" class="btn small" data-up="${k}" ${i === 0 ? "disabled" : ""} aria-label="Move ${F.esc(Prefs.HOME_SECTIONS[k])} up">↑</button>
          <button type="button" class="btn small" data-down="${k}" ${i === order.length - 1 ? "disabled" : ""} aria-label="Move ${F.esc(Prefs.HOME_SECTIONS[k])} down">↓</button>
        </span></li>`).join("");
      if (focusSel) { const el = document.querySelector(focusSel); (el && !el.disabled ? el : document.querySelector(focusSel.replace(/data-(up|down)/, (m, d) => d === "up" ? "data-down" : "data-up")))?.focus(); }
    };
    drawHome();
    document.getElementById("home-order").addEventListener("click", (e) => {
      const b = e.target.closest("[data-up], [data-down]"); if (!b) return;
      const { order, off } = Prefs.homeLayout(), k = b.dataset.up || b.dataset.down, i = order.indexOf(k), j = b.dataset.up ? i - 1 : i + 1;
      if (j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j], order[i]];
      Prefs.setHomeLayout(order, off);
      drawHome(`[data-${b.dataset.up ? "up" : "down"}="${k}"]`);
      document.getElementById("home-order-status").textContent = `${Prefs.HOME_SECTIONS[k]} moved to position ${j + 1} of ${order.length}.`;
    });
    document.getElementById("home-order").addEventListener("change", (e) => {
      const c = e.target.closest("[data-home]"); if (!c) return;
      const { order, off } = Prefs.homeLayout();
      c.checked ? off.delete(c.dataset.home) : off.add(c.dataset.home);
      Prefs.setHomeLayout(order, off);
    });
    const sec = params && params.get("s");   // #/settings?s=home, ?s=backup, ...: jump to that section (after the router scrolls to the top)
    if (sec) setTimeout(() => document.getElementById(sec === "home" ? "home-settings" : document.getElementById(`set-${sec}-group`) ? `set-${sec}-group` : "set-" + sec)?.scrollIntoView(), 0);
    on("chart", (v) => localStorage.setItem("stockscope.chart.type", v));

    const drawScreens = () => {
      const list = Prefs.screens();
      document.getElementById("screens-list").innerHTML = list.length
        ? `<ul class="mini-list">${list.map((x) => `<li><span><a href="#/screener?${F.esc(x.query)}">${F.esc(x.name)}</a></span>
            <button type="button" class="btn small danger" data-del="${F.esc(x.name)}" aria-label="Delete saved screen ${F.esc(x.name)}">Delete</button></li>`).join("")}</ul>`
        : '<p class="muted">No saved screens yet.</p>';
    };
    drawScreens();
    document.getElementById("screens-list").addEventListener("click", (e) => {
      const b = e.target.closest("[data-del]"); if (!b) return;
      Prefs.deleteScreen(b.dataset.del); drawScreens();
      document.getElementById("set-screens").focus?.();
    });

    const pref = document.getElementById("count-pref");
    if (pref) {
      const show = () => {
        pref.innerHTML = Stats.browserSaysNo() ? "Your browser is asking not to be tracked, so your visits aren't counted."
          : Stats.active() ? 'Your visits are being counted. <button type="button" class="linkish" id="count-toggle" data-on="0">Stop counting my visits</button>'
          : 'Your visits are not being counted. <button type="button" class="linkish" id="count-toggle" data-on="1">Count my visits again</button>';
        document.getElementById("count-toggle")?.addEventListener("click", (e) => { Stats.setCounting(e.target.dataset.on === "1"); show(); });
      };
      show();
    }

    const status = document.getElementById("backup-status"), confirmBox = document.getElementById("backup-confirm");
    document.getElementById("backup-save").addEventListener("click", () => {
      const b = Prefs.backup();
      const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 1)], { type: "application/json" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `stockscope-backup-${b.saved.slice(0, 10)}.json` });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = "Backup downloaded. Keep the file somewhere you can reach from your other device.";
    });
    document.getElementById("backup-file").addEventListener("change", async (e) => {
      const file = e.target.files[0]; e.target.value = "";
      if (!file) return;
      const r = Prefs.readBackup(await file.text());
      if (r.ok && r.data["stockscope.paper.v1"] && window.Paper) {   // the same checks as the portfolio page's own restore
        let pf = null; try { pf = JSON.parse(r.data["stockscope.paper.v1"]); } catch { /* reported below */ }
        const bad = pf && Array.isArray(pf.portfolios) && !pf.portfolios.length && !r.portfoliosOnly ? null : Paper.check(pf);
        if (bad) { r.ok = false; r.error = `Couldn't restore: ${bad}`; }
      }
      if (!r.ok) { confirmBox.hidden = true; status.textContent = r.error; return; }
      status.textContent = "";
      confirmBox.hidden = false;
      confirmBox.innerHTML = `<p><b>Restore this backup${r.saved ? ` from ${F.date(r.saved.slice(0, 10))}` : ""}?</b> It holds ${F.esc(r.summary)}.
        ${r.portfoliosOnly ? "It's a paper portfolio backup, so it replaces only your portfolios. Your watchlist and settings stay as they are."
          : `It replaces what this browser has now: ${F.esc(mine)}.`}</p>
        <button type="button" class="btn primary" id="restore-yes">Restore</button> <button type="button" class="btn" id="restore-no">Cancel</button>`;
      document.getElementById("restore-yes").focus();
      document.getElementById("restore-yes").addEventListener("click", () => {
        if (r.portfoliosOnly) Object.entries(r.data).forEach(([k, v]) => localStorage.setItem(k, v));
        else Prefs.restore(r.data);
        setTheme(localStorage.getItem("stockscope.theme") || "");
        settingsPage();
        document.getElementById("backup-status").textContent = r.portfoliosOnly ? "Restored your paper portfolios." : "Restored. Your watchlist, portfolios and settings are back.";
      });
      document.getElementById("restore-no").addEventListener("click", () => { confirmBox.hidden = true; status.textContent = "Nothing was changed."; });
    });

    const clearBox = document.getElementById("clear-confirm");
    document.getElementById("clear-all").addEventListener("click", () => { clearBox.hidden = false; document.getElementById("clear-no").focus(); });
    document.getElementById("clear-no").addEventListener("click", () => { clearBox.hidden = true; document.getElementById("clear-all").focus(); });
    document.getElementById("clear-yes").addEventListener("click", () => {
      Prefs.clearAll(); setTheme("");
      settingsPage();
      document.getElementById("backup-status").textContent = "Deleted. StockScope is back to how a first-time visitor sees it.";
    });
  }

  // ---------- static pages ----------
  function learn(params) {
    setNav("learn"); app.innerHTML = window.LEARN_HTML;
    const el = params && params.get("g") && document.getElementById("g-" + params.get("g"));
    if (el) setTimeout(() => { el.scrollIntoView({ block: "center" }); el.classList.add("flash"); }, 0);   // after the router scrolls to the top
  }
  function method() { setNav("method"); app.innerHTML = window.METHOD_HTML; }
  function about(params) {
    setNav("about"); app.innerHTML = window.ABOUT_HTML();
    const pref = document.getElementById("count-pref");
    if (pref && window.Stats) {
      const show = () => {
        pref.innerHTML = Stats.browserSaysNo() ? "Your browser is asking not to be tracked, so your visits aren't counted."
          : Stats.active() ? 'Your visits are being counted. <button type="button" class="linkish" id="count-toggle" data-on="0">Stop counting my visits</button>'
          : 'Your visits are not being counted. <button type="button" class="linkish" id="count-toggle" data-on="1">Count my visits again</button>';
        document.getElementById("count-toggle")?.addEventListener("click", (e) => { Stats.setCounting(e.target.dataset.on === "1"); show(); });
      };
      show();
    }
    const id = params.get("s");
    if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView(), 0);   // after the router scrolls to the top
  }

  // helpers shared with portfolio.js
  window.SS = { load, summary, stockData, link, starBtn, failed };

  /** Tables that scroll sideways (mostly on phones) need to be reachable with the keyboard to scroll them. */
  /** Long tables (on Method, Learn and About too) scroll inside their own box instead of widening the page. */
  function wrapTables() {
    app.querySelectorAll("table").forEach((t) => {
      if (t.closest(".table-wrap")) return;
      const w = document.createElement("div"); w.className = "table-wrap";
      t.replaceWith(w); w.appendChild(t);
    });
  }

  function keyboardScroll() {
    app.querySelectorAll(".table-wrap").forEach((w) => {
      if (w.scrollWidth <= w.clientWidth + 1 || w.querySelector("a, button, input, select, [tabindex]")) return;
      const h = w.closest(".card")?.querySelector("h2");
      w.tabIndex = 0; w.setAttribute("role", "region");
      w.setAttribute("aria-label", (h ? h.textContent.replace("?", "").trim() + ": " : "") + "scrollable table");
    });
  }

  // ---------- router ----------
  let redrawing = false;
  async function route() {
    const hash = location.hash.replace(/^#\/?/, "");
    const [path, query] = hash.split("?");
    const params = new URLSearchParams(query || "");
    const parts = path.split("/");
    if (hash === "app") return;   // the "Skip to content" link (handled below); not a page
    if (/^fund-/.test(hash)) { history.replaceState(null, "", "#/investors?fund=" + hash.slice(5)); return route(); }   // old fund links
    dropGalaxy();
    try {
      if (parts[0] === "stock" && parts[1]) await stock(decodeURIComponent(parts[1]).toUpperCase());
      else if (parts[0] === "screener") await screener(params);
      else if (parts[0] === "investors") await investorsPage();
      else if (parts[0] === "compare") { setNav("compare"); await window.comparePage(app, params); }
      else if (parts[0] === "portfolio") { setNav("portfolio"); await window.portfolioPage(app, params); }
      else if (parts[0] === "alerts") { setNav("alerts"); await window.alertsPage(app, params); }
      else if (parts[0] === "learn") learn(params);
      else if (parts[0] === "method") method();
      else if (parts[0] === "about") about(params);
      else if (parts[0] === "market") await market();
      else if (parts[0] === "topfunds") { setNav("topfunds"); await window.topFundsPage(app, params); }
      else if (parts[0] === "congress") { setNav("congress"); await window.congressPage(app, params); }
      else if (parts[0] === "galaxy") await galaxyPage(params);
      else if (parts[0] === "settings") await settingsPage(params);
      else if (!parts[0] || parts[0] === "home") await home();
      else { setNav(""); app.innerHTML = `<h1>Page not found</h1><p>There's no page at <code>#/${F.esc(path)}</code>. It may be an old or mistyped link.</p><p><a class="btn primary" href="#/">Go to Home</a> <a class="btn" href="#/screener">Browse every stock</a></p>`; }
      const after = window.__afterRoute; window.__afterRoute = null;
      if (after) after(); else window.scrollTo(0, 0);
      if (parts[0] === "investors" && params.get("fund")) document.getElementById("fund-" + params.get("fund"))?.scrollIntoView();
      wrapTables();
      keyboardScroll();
      // each page gets its own tab title, so history and tabs can be told apart
      const h1 = app.querySelector("h1");
      document.title = parts[0] && parts[0] !== "home" && h1 ? `${(h1.dataset.title || h1.textContent).trim()} · StockScope` : "StockScope - growth stock research";
      window.Alerts.badge();    // watchlist or portfolio may have changed
      const ae = document.activeElement;   // a page picked from a menu: focus its heading, not <body> or a closed menu
      if (h1 && !redrawing && (ae === document.body || !ae.offsetParent || ae.closest(".nav-more-menu, .more-menu, .nav"))) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); }
    } catch (err) {
      console.error(err);
      app.innerHTML = failed("this page");
    }
  }
  window.addEventListener("hashchange", route);

  // ---------- newer prices while a page is open ----------
  /** Redraws the open page with the newest prices, in place. Returns false if someone is in the middle of using it. */
  async function redraw() {
    const [page, ticker] = location.hash.replace(/^#\/?/, "").split("?")[0].split("/");
    footer();
    if (page === "stock") {
      const box = document.getElementById("stock-price");
      if (!box) return true;
      const d = await stockData(decodeURIComponent(ticker).toUpperCase());
      if (!box.isConnected) return true;
      box.innerHTML = priceLine(d);
      document.getElementById("stock-targets").innerHTML = analystBar(d.fundamentals, d.quote.price);
      return true;
    }
    if (!["", "home", "market", "portfolio"].includes(page)) return true;    // the rest show the newest prices when opened
    const on = document.activeElement, typed = [...app.querySelectorAll("input, textarea")].some((x) => (x.type === "checkbox" ? x.checked !== x.defaultChecked : x.value !== x.defaultValue));
    if (typed || app.querySelector("details[open]") || document.querySelector(".term-pop") || (app.contains(on) && !/^H1$/.test(on.tagName))) return false;
    const y = window.scrollY;
    window.__afterRoute = () => window.scrollTo(0, y);
    redrawing = true;
    try { await route(); } finally { redrawing = false; }
    return true;
  }
  let owed = false;       // newer prices are here, but the page was in use
  const newPrices = async () => { owed = !(await redraw().catch(() => true)); };
  Live.watch(newPrices);
  setInterval(() => { if (owed && !document.hidden) newPrices(); }, 15e3);
  // a chosen start page applies when the site is opened at its main address (no #/... in it)
  if (!location.hash && Prefs.startPage()) history.replaceState(null, "", "#/" + Prefs.startPage());
  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    // the simple SVG chart redraws to fit; the interactive one resizes itself (and phones fire resize while scrolling)
    resizeTimer = setTimeout(() => { if (document.getElementById("price-chart") && !window.LightweightCharts) document.querySelector("#range button.on")?.click(); }, 200);
  });
  route();
})();
