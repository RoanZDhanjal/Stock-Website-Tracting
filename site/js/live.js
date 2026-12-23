/* Daytime prices. The daily build (pipeline/build.py) writes closing prices with the grades; a second GitHub job
   (.github/workflows/quotes.yml) fetches the latest prices every 15 minutes or so while the market is open and puts them
   in one small file, SITE.quotes. This lays them over the summary, so every page shows them and says what time they are
   from. Grades, risk and timing signals stay as built: they are defined on closing prices.
   If the file can't be read, or is no newer than the build, pages show the closing prices. */
(function () {
  const F = typeof window !== "undefined" ? window.F : require("./format.js");
  const EVERY = 5 * 60e3;      // how often an open page looks for newer prices
  const WAIT = 1200;           // how long a page waits for the first ones before showing closing prices

  const usable = (q) => !!q && typeof q === "object" && /^\d{4}-\d{2}-\d{2}$/.test(q.day) && !Number.isNaN(Date.parse(q.at)) && !!q.q && typeof q.q === "object";

  /** One stock with its latest price. `close` keeps the closing price the grades were made with.
      A price far from that close is a share split, or a mistake: the stock then keeps its close. */
  function latest(r, q) {
    const [price, before] = q || [];
    if (!(price > 0) || !(before > 0)) return { ...r, close: r.price, change_1d: null };
    const step = price / r.price;
    if (!(before / r.price > 0.6 && before / r.price < 1.67)) return { ...r, close: r.price, change_1d: null };
    const out = { ...r, close: r.price, price, change_1d: price / before - 1, live: true };
    if (F.ok(r.change_ytd)) out.change_ytd = (1 + r.change_ytd) * step - 1;
    if (F.ok(r.analyst_upside)) out.analyst_upside = (1 + r.analyst_upside) / step - 1;
    return out;
  }

  /** The summary with the latest prices in it. `price_day` is the market day the prices are from, `as_of` stays the
      day of the closing prices behind the grades; they differ while a market day is running. */
  function merge(sum, q) {
    if (!usable(q) || !(q.day > sum.as_of)) return { ...sum, price_day: sum.as_of, price_at: null };
    const each = (rows) => (rows || []).map((r) => (r.ended ? r : latest(r, q.q[r.ticker])));
    return { ...sum, price_day: q.day, price_at: q.open ? q.at : null, benchmarks: each(sum.benchmarks), stocks: each(sum.stocks), extra: each(sum.extra) };
  }

  /** A stock page's data with the latest price, from its row in the summary. */
  function stock(d, sum) {
    const r = sum && sum.price_day > d.quote.date && sum.stocks.find((x) => x.ticker === d.ticker);
    if (!r || !r.live) return d;
    return { ...d, quote: { ...d.quote, close: d.quote.price, price: r.price, change_1d: r.change_1d, change_ytd: r.change_ytd, live_day: sum.price_day, live_at: sum.price_at } };
  }

  const time = (at) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(new Date(at)).replace(/\s/g, " ").toLowerCase();
  /** "Prices at 2:45 pm New York time on Dec 23, 2026", or "Market close on Dec 23, 2026". */
  const stamp = (sum) => (sum.price_at ? `Prices at ${time(sum.price_at)} New York time on ${F.date(sum.price_day)}` : `Market close on ${F.date(sum.price_day)}`);
  /** A reminder for pages that show grades or signals next to daytime prices; "" when both are from the same close. */
  const basis = (sum) => (sum.price_day > sum.as_of ? `Grades and signals use the ${F.date(sum.as_of, true)} close.` : "");

  const api = { usable, merge, stock, time, stamp, basis, overlay: async (sum) => merge(sum, null), watch() {} };

  if (typeof window !== "undefined") {
    let quotes = null, lookedAt = 0, looking = null, waiting = 0, shown = null, changed = () => {};

    function look() {
      const url = window.SITE && window.SITE.quotes;
      if (!url || looking || Date.now() - lookedAt < EVERY) return looking;
      looking = fetch(url, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((q) => {
        lookedAt = Date.now(); looking = null;
        if (usable(q)) quotes = q;
        if (quotes && quotes.at !== shown && !waiting) changed();     // arrived after the page was drawn
      });
      return looking;
    }

    let last = {};             // the same objects until something changes, so pages can compare them
    api.overlay = async (sum) => {
      if (sum.as_of < F.nyDay()) {
        const p = look();
        if (p && !quotes) {
          waiting++;
          await Promise.race([p, new Promise((done) => setTimeout(done, WAIT))]);
          waiting--;
        }
      }
      if (last.sum !== sum || last.quotes !== quotes) last = { sum, quotes, out: merge(sum, quotes) };
      shown = quotes && quotes.at;
      return last.out;
    };
    /** Calls `fn` when newer prices have arrived for a page that is open and visible. */
    api.watch = (fn) => {
      changed = fn;
      const tick = () => { if (!document.hidden) look(); };
      setInterval(tick, 60e3);
      document.addEventListener("visibilitychange", tick);
    };
    window.Live = api;
  }
  if (typeof module !== "undefined") module.exports = api;
})();
