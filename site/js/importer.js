/* Reading a portfolio from someone's own spreadsheet: CSV/TSV files, cells pasted from Google
   Sheets or Excel, or a Google Sheets link. Pure functions with no page code, so they can be tested
   in Node (tests/js/importer.test.mjs). Nothing here leaves the browser except the request to
   Google when a sheet link is used. */
(function (root) {
  const MAX_ROWS = 2000;
  const MAX_BYTES = 2 * 1024 * 1024;

  // Header names we understand, after lower-casing and removing everything but letters and digits.
  const HEADERS = {
    date: ["date", "tradedate", "transactiondate", "purchasedate", "datepurchased", "buydate", "datebought", "dateacquired",
      "acquired", "opendate", "dateopened", "rundate", "day", "when"],
    ticker: ["ticker", "symbol", "tickersymbol", "stock", "stockticker", "stocksymbol", "code"],
    side: ["action", "side", "type", "transaction", "transactiontype", "buysell", "buyorsell", "trade", "tradetype", "order"],
    shares: ["shares", "quantity", "qty", "units", "numberofshares", "noofshares", "sharecount", "sharesbought", "shareqty", "amountofshares"],
    amount: ["amount", "dollars", "usd", "amountusd", "invested", "amountinvested", "investment", "totalcost", "costbasis", "costbasistotal", "totalcostbasis", "cost",
      "total", "totalamount", "positionsize", "allocation", "buyamount", "dollaramount", "moneyinvested"],
    price: ["price", "pricepershare", "sharesprice", "fillprice", "buyprice", "purchaseprice", "entryprice", "entry", "avgcost",
      "averagecost", "averagecostbasis", "avgcostbasis", "costbasispershare", "averagecostpershare", "avgprice", "averageprice", "costpershare", "executionprice", "tradeprice", "priceusd", "unitprice"],
    stop: ["stop", "stoploss", "stopprice", "stoplossprice", "sl", "stoplevel"],
    target: ["target", "targetprice", "selltarget", "sellprice", "takeprofit", "tp", "pricetarget", "exittarget"],
    note: ["note", "notes", "reason", "why", "thesis", "comment", "comments", "memo", "description"],
  };
  const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

  /** Split CSV / TSV / semicolon text into rows of cells. Handles quotes, "" escapes, CRLF and a BOM. */
  function parseDelimited(text) {
    text = String(text ?? "").replace(/^\uFEFF/, "");
    const first = text.split(/\r?\n/).find((l) => l.trim()) || "";
    const count = (ch) => first.split(ch).length - 1;
    const delim = count("\t") ? "\t" : count(",") >= count(";") ? "," : ";";
    const rows = [];
    let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"' && cell === "") q = true;
      else if (c === delim) { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some((x) => x !== ""));
  }

  /** Find the header row (it may sit under a title row) and which column holds what. */
  function findColumns(rows) {
    for (let h = 0; h < Math.min(rows.length, 10); h++) {
      const cols = {};
      rows[h].forEach((cell, i) => {
        const n = norm(cell);
        for (const [key, names] of Object.entries(HEADERS)) {
          if (cols[key] === undefined && names.includes(n)) { cols[key] = i; break; }
        }
      });
      if (cols.ticker !== undefined && (cols.shares !== undefined || cols.amount !== undefined)) return { header: h, cols };
    }
    return null;
  }

  /** "$1,234.50" → 1234.5, "(12)" → -12, "15%" → {pct}. Returns null for blanks and non-numbers. */
  function parseNumber(s) {
    let t = String(s ?? "").trim();
    if (!t || t === "-" || t === "—") return null;
    let neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    const pct = /%\s*$/.test(t);
    t = t.replace(/[%$€£\s,]/g, "").replace(/^(USD|US)/i, "");
    if (!/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(t)) return null;
    let v = parseFloat(t);
    if (neg) v = -v;
    return pct ? { value: v / 100, pct: true } : { value: v, pct: false };
  }

  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  const iso = (y, m, d) => {
    if (y < 100) y += 2000;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return dt.toISOString().slice(0, 10);
  };
  /** Dates as spreadsheets write them → "YYYY-MM-DD". Slashed dates are read month first (US style). */
  function parseDate(s) {
    const t = String(s ?? "").trim();
    if (!t) return null;
    let m;
    if ((m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/))) return iso(+m[1], +m[2], +m[3]);
    if ((m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:\s.*)?$/))) return iso(+m[3], +m[1], +m[2]);
    if ((m = t.match(/^(\d{1,2})[-\s]([A-Za-z]{3,9})\.?[-\s,]+(\d{2}|\d{4})$/))) {
      const mo = MONTHS[m[2].slice(0, 4).toLowerCase()] || MONTHS[m[2].slice(0, 3).toLowerCase()];
      return mo ? iso(+m[3], mo, +m[1]) : null;
    }
    if ((m = t.match(/^(?:[A-Za-z]{3,9},?\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/))) {
      const mo = MONTHS[m[1].slice(0, 4).toLowerCase()] || MONTHS[m[1].slice(0, 3).toLowerCase()];
      return mo ? iso(+m[3], mo, +m[2]) : null;
    }
    if (/^\d{5}(\.\d+)?$/.test(t)) {          // spreadsheet serial number (days since 1899-12-30)
      const n = Math.floor(+t);
      if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 864e5).toISOString().slice(0, 10);
    }
    return null;
  }

  /** "Buy", "BOUGHT", "B", "YOU BOUGHT …" → buy; "sell", "SLD" … → sell; "" → undefined; anything else → null (skip). */
  function parseSide(s) {
    const t = String(s ?? "").trim().toLowerCase();
    if (!t) return undefined;
    if (/^(b|bot|long|add|open)$/.test(t) || /\b(buy|bought|purchase|purchased)\b/.test(t)) return "buy";
    if (/^(s|sld|close|trim|exit)$/.test(t) || /\b(sell|sold|sale)\b/.test(t)) return "sell";
    return null;
  }

  /** "$nvda" → "NVDA", "BRK.B" → "BRK-B". Null if it doesn't look like a ticker. */
  function normTicker(s) {
    let t = String(s ?? "").trim().toUpperCase().replace(/^\$/, "");
    t = t.replace(/^(NASDAQ|NYSE|NYSEARCA|AMEX|BATS|ARCA):/, "");
    t = t.replace(/\.(?=[A-Z]$)/, "-");
    return /^[A-Z][A-Z0-9-]{0,9}$/.test(t) ? t : null;
  }

  /**
   * Turn spreadsheet text into normalized rows. Each row keeps its line number so problems can be
   * reported against the user's sheet. Prices are not looked up here (see portfolio.js).
   */
  function readRows(text) {
    if (String(text ?? "").length > MAX_BYTES) return { error: "That file is over 2 MB. Export just the trades or holdings tab." };
    if (/^PK\u0003\u0004/.test(text)) return { error: "That looks like an Excel (.xlsx) file. In Excel or Google Sheets, use File → Download / Save as → CSV, then upload the CSV." };
    if (/^\s*<(!doctype|html)/i.test(text)) return { error: "Got a web page instead of spreadsheet data. If this came from a link, check that the sheet is shared." };
    const rows = parseDelimited(text);
    if (!rows.length) return { error: "No data found. Include the header row (for example: Date, Ticker, Action, Shares, Price)." };
    const found = findColumns(rows);
    if (!found) return { error: "Couldn't find the columns. The sheet needs a header row with a Ticker (or Symbol) column and a Shares or Amount column." };
    const { header, cols } = found;
    const get = (r, k) => (cols[k] === undefined ? "" : r[cols[k]] ?? "");
    const out = [], issues = [];
    const body = rows.slice(header + 1);
    // a column called "Type" in a brokerage holdings file means ETF / Stock, not Buy / Sell: if none of its
    // values reads as a buy or a sell, it isn't the trade side, so every row is a holding to buy
    if (cols.side !== undefined) {
      const vals = body.map((r) => String(r[cols.side] ?? "").trim()).filter(Boolean);
      if (vals.length && vals.every((v) => parseSide(v) === null)) delete cols.side;
    }
    if (body.length > MAX_ROWS) return { error: `That's ${body.length} rows; the limit is ${MAX_ROWS}.` };
    body.forEach((r, i) => {
      const line = header + i + 2;          // 1-based, counting the header
      const rawT = get(r, "ticker");
      if (!rawT || /^(total|totals|cash|sum|pending.*)$/i.test(rawT.trim())) return;   // blank / summary rows
      if (/\*\*$/.test(rawT.trim()) || /money\s*market/i.test(r.join(" "))) {   // brokerage cash sweep, e.g. SPAXX**
        issues.push({ line, ticker: rawT, reason: "Cash in a money-market fund: left out. Add it to your starting cash if you want it counted" }); return;
      }
      const ticker = normTicker(rawT);
      if (!ticker) { issues.push({ line, ticker: rawT, reason: "Not a ticker symbol" }); return; }
      const side = parseSide(get(r, "side"));
      if (side === null) { issues.push({ line, ticker, reason: `Skipped "${get(r, "side")}" (only buys and sells are imported)` }); return; }
      const rawDate = get(r, "date");
      const date = parseDate(rawDate);
      if (rawDate && !date) { issues.push({ line, ticker, reason: `Couldn't read the date "${rawDate}"` }); return; }
      const sh = parseNumber(get(r, "shares")), amt = parseNumber(get(r, "amount")), px = parseNumber(get(r, "price"));
      let shares = sh && !sh.pct ? sh.value : null;
      let s2 = side;
      if (shares !== null && shares < 0) { shares = -shares; s2 = s2 || "sell"; }
      const amount = amt && !amt.pct ? Math.abs(amt.value) : null;
      const price = px && !px.pct && px.value > 0 ? px.value : null;
      if (shares === 0 || (shares === null && amount === null && (s2 || "buy") === "buy")) {
        issues.push({ line, ticker, reason: "No shares or amount" }); return;
      }
      const level = (k) => { const v = parseNumber(get(r, k)); return v && v.value > 0 ? v : null; };
      out.push({ line, ticker, side: s2 || "buy", date, shares, amount, price, stop: level("stop"), target: level("target"),
        note: String(get(r, "note")).slice(0, 300) });
    });
    return { rows: out, issues, columns: Object.keys(cols), headerLine: header + 1 };
  }

  /**
   * Google Sheets URLs to try for a sharing link, an /edit link (with #gid=) or a "Publish to web"
   * link. Any other https URL is returned as is (e.g. a raw CSV file).
   */
  function sheetCsvUrls(url, tab = "") {
    let u;
    try { u = new URL(String(url).trim()); } catch { throw new Error("That isn't a link. Paste the full address, starting with https://"); }
    if (u.protocol !== "https:") throw new Error("Use an https:// link.");
    const gid = (u.hash.match(/gid=(\d+)/) || u.search.match(/gid=(\d+)/) || [])[1];
    if (u.hostname === "docs.google.com") {
      let m;
      if ((m = u.pathname.match(/\/spreadsheets\/d\/e\/([\w-]+)/))) {
        const base = `https://docs.google.com/spreadsheets/d/e/${m[1]}/pub?output=csv`;
        return [gid ? `${base}&single=true&gid=${gid}` : base];
      }
      if ((m = u.pathname.match(/\/spreadsheets\/d\/([\w-]+)/))) {
        const id = m[1];
        const which = tab ? `sheet=${encodeURIComponent(tab)}` : `gid=${gid || 0}`;
        return [`https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv&${which}`,
          `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&${tab ? "" : `gid=${gid || 0}`}`.replace(/&$/, "")];
      }
      throw new Error("That Google link isn't a spreadsheet. Open the sheet and copy the address from the browser bar.");
    }
    return [u.toString()];
  }

  /** Fetch a sheet as CSV text from the browser. Throws an Error with advice the user can act on. */
  async function fetchSheet(url, tab = "", fetchImpl = (typeof fetch !== "undefined" ? fetch : null)) {
    const urls = sheetCsvUrls(url, tab);
    let last = null;
    for (const u of urls) {
      try {
        const r = await fetchImpl(u, { credentials: "omit", cache: "no-store" });
        if (!r.ok) { last = new Error(`The sheet answered with HTTP ${r.status}.`); continue; }
        const text = await r.text();
        if (/^\s*<(!doctype|html)/i.test(text)) { last = new Error("not shared"); continue; }
        return text;
      } catch (e) { last = e; }
    }
    const google = /docs\.google\.com/.test(urls[0]);
    throw new Error(google
      ? "Couldn't read the sheet. In Google Sheets choose Share → General access → \"Anyone with the link\" (Viewer), or File → Share → Publish to web, then try again. Or download it as CSV and upload the file instead."
      : `Couldn't load that link (${last ? last.message : "no response"}). Make sure it opens a CSV file without signing in.`);
  }

  const COLS = ["date", "ticker", "action", "shares", "price", "stop", "target", "note"];
  const csvCell = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  /** Portfolio trades → CSV in the same format the importer reads. */
  function toCSV(txns) {
    const rows = [...txns].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq))
      .map((t) => [t.date, t.ticker, t.side, +t.shares.toFixed(6), +t.price.toFixed(4), t.stop ? +t.stop.toFixed(2) : "",
        t.target ? +t.target.toFixed(2) : "", t.note || ""]);
    return [COLS, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
  }

  const TEMPLATE = [
    "date,ticker,action,shares,amount,price,stop,target,note",
    "2025-01-06,NVDA,buy,,2000,,15%,40%,AI chip leader",
    "2025-01-06,VOO,buy,,5000,,,,Core index fund",
    "2025-03-10,MSFT,buy,10,,,,,",
    "2025-06-02,AAPL,buy,,1500,,12%,,Note: leave price blank to use that day's close",
    "2025-09-15,NVDA,sell,5,,,,,Taking some profit",
  ].join("\n") + "\n";

  const api = { parseDelimited, findColumns, parseNumber, parseDate, parseSide, normTicker, readRows, sheetCsvUrls, fetchSheet,
    toCSV, TEMPLATE, HEADERS, MAX_ROWS };
  root.Importer = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
