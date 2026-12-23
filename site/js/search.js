/* Search box with suggestions as you type (ARIA combobox). Matches tickers, company names, sectors and
   categories, and forgives small typos in names ("nvidea", "micorsoft"). Press / anywhere to jump to it. */
(function () {
  const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]+/g, " ").trim();

  /** True if a and b differ by at most one edit (insert, delete, change or swap two neighbours). */
  function nearly(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (a.slice(i + 1) === b.slice(i + 1)) return true;                                  // change
    if (a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)) return true;     // insert / delete
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);  // swap
  }

  /** Names people use that aren't in the company's own name. */
  const NICKNAMES = { GOOGL: "google youtube", META: "facebook instagram whatsapp", KO: "coke", BRK: "warren buffett geico", "BRK-B": "warren buffett geico",
    MCD: "mcdonalds", PG: "p&g tide pampers", JNJ: "j&j", AMZN: "aws", MSFT: "xbox windows azure linkedin", TSM: "tsmc", BAC: "bofa", JPM: "chase jp morgan",
    LLY: "lilly", AAPL: "iphone", DIS: "espn", CRM: "slack", SQ: "square cash app", XYZ: "square cash app", GE: "general electric", IBM: "big blue",
    HD: "homedepot", V: "visa", XOM: "exxon mobil", T: "att", VZ: "verizon", SPY: "s&p sp500 index", QQQ: "nasdaq" };

  /** Score one stock against the query; 0 means no match. */
  function score(r, q) {
    const t = r.ticker.toLowerCase(), name = norm(r.company + " " + (r.name || "") + " " + (NICKNAMES[r.ticker] || "")), words = name.split(" ");
    if (t === q || t.replace(/[^a-z0-9]/g, "") === q.replace(/ /g, "")) return 100;     // "BRK.B", "brkb" and "BRK-B"
    if (t.startsWith(q)) return 80 - (t.length - q.length);
    if (words.some((w) => w.startsWith(q))) return 60;
    if (name.includes(q)) return 50;
    if (norm(r.sector).includes(q) || norm(r.category).includes(q) || norm(r.market_sector).includes(q)) return 30;
    if (q.length >= 4 && words.some((w) => w.length >= 4 && (nearly(w, q) || nearly(w.slice(0, q.length), q)))) return 20;
    return 0;
  }

  /** Best matches for a query, best first. */
  function rank(stocks, query, limit = 8) {
    const q = norm(query);
    if (!q) return [];
    return stocks.map((r) => [score(r, q), r]).filter(([s]) => s > 0)
      .sort((a, b) => b[0] - a[0] || !!a[1].extra - !!b[1].extra || (b[1].market_cap || 0) - (a[1].market_cap || 0))
      .slice(0, limit).map(([, r]) => r);
  }

  /** Wire a search box. The header box is the default; the home page passes its own ids, a different option-id prefix and no "/" shortcut. */
  function init(getStocks, opts = {}) {
    const o = { form: "search", input: "search-input", list: "search-list", prefix: "sr-", slash: true, ...opts };
    const form = document.getElementById(o.form), input = document.getElementById(o.input), list = document.getElementById(o.list);
    if (!form || !input || !list) return;
    let items = [], active = -1;
    const esc = window.F.esc;

    const close = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); active = -1; };
    const go = (hash) => { close(); input.value = ""; input.blur(); location.hash = hash; };
    const mark = (i) => {
      active = i;
      list.querySelectorAll("[role=option]").forEach((o, j) => o.setAttribute("aria-selected", j === i));
      if (i >= 0) { input.setAttribute("aria-activedescendant", o.prefix + i); list.children[i]?.scrollIntoView({ block: "nearest" }); }
      else input.removeAttribute("aria-activedescendant");
    };
    async function update() {
      const q = input.value.trim();
      if (!q) return close();
      items = rank(await getStocks(), q);
      list.innerHTML = items.length
        ? items.map((r, i) => `<li role="option" id="${o.prefix}${i}" aria-selected="false" data-t="${esc(r.ticker)}">
            <b>${esc(r.ticker)}</b> <span class="sr-co">${esc(r.company)}</span><span class="sr-cat">${esc(r.category)}</span></li>`).join("")
        : `<li class="sr-none">StockScope doesn't cover "${esc(q)}". Try another name, or <a href="#/screener?risk=any">see every stock it researches</a>.</li>`;
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      mark(items.length ? 0 : -1);
    }

    input.addEventListener("input", update);
    input.addEventListener("focus", () => { if (input.value.trim()) update(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (list.hidden) { update(); return; }
        e.preventDefault();
        const n = items.length; if (!n) return;
        mark(((active + (e.key === "ArrowDown" ? 1 : -1)) % n + n) % n);
      } else if (e.key === "Escape") { if (!list.hidden) { e.preventDefault(); close(); } else input.blur(); }
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      const hit = items[active] || items[0];
      if (hit) go(`#/stock/${encodeURIComponent(hit.ticker)}`);
      else update();      // the list says it isn't covered
    });
    list.addEventListener("mousedown", (e) => e.preventDefault());   // keep focus in the box while clicking
    list.addEventListener("click", (e) => { if (e.target.closest("a")) { close(); input.value = ""; return; } const o = e.target.closest("[data-t]"); if (o) go(`#/stock/${encodeURIComponent(o.dataset.t)}`); });
    input.addEventListener("blur", () => setTimeout(close, 100));
    if (o.slash) document.addEventListener("keydown", (e) => {
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !/^(input|textarea|select)$/i.test(document.activeElement?.tagName || "") && !document.activeElement?.isContentEditable) {
        e.preventDefault(); input.focus();
      }
    });
  }

  const API = { rank, nearly, init };
  if (typeof window !== "undefined") window.Search = API;
  if (typeof module !== "undefined") module.exports = API;
})();
