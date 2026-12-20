/* Page-view counts with GoatCounter (https://www.goatcounter.com): no cookies, no personal data stored.
   Off until SITE.goatcounter in content.js holds a GoatCounter site code. It never counts visitors whose browser
   sends Do Not Track or Global Privacy Control, or who turn counting off on the About page (stored in this browser). */
(function () {
  const OPT_OUT = "stockscope.nocount";
  const code = (window.SITE && window.SITE.goatcounter || "").trim();
  const endpoint = !code ? "" : /^https:\/\//.test(code) ? code.replace(/\/?$/, "").replace(/(\/count)?$/, "/count")
    : `https://${code.replace(/\.goatcounter\.com$/, "")}.goatcounter.com/count`;
  const browserSaysNo = () => navigator.doNotTrack === "1" || window.doNotTrack === "1" || navigator.globalPrivacyControl === true;
  const optedOut = () => localStorage.getItem(OPT_OUT) === "1";

  /** "#/stock/NVDA?x=1" -> "/stock/NVDA". Filters and other query details are left out. */
  const pathOf = (hash) => "/" + (hash || "").replace(/^#\/?/, "").split("?")[0].replace(/\/+$/, "");

  let ready = false, first = true, last = null;
  function count() {
    if (!ready || optedOut()) return;
    const path = pathOf(location.hash);
    if (path === last || /^\/fund-/.test(path)) return;   // same page, or an in-page jump on the Superinvestors page
    last = path;
    window.goatcounter.count({ path, title: "StockScope " + path, referrer: first ? document.referrer : "" });
    first = false;
  }

  function start() {
    if (!endpoint || browserSaysNo() || optedOut() || ready || document.querySelector("script[data-goatcounter]")) return;
    window.goatcounter = { no_onload: true, no_events: true };
    const s = document.createElement("script");
    s.async = true;
    s.src = "vendor/goatcounter/count.js";
    s.dataset.goatcounter = endpoint;
    s.onload = () => { ready = true; count(); };
    document.head.appendChild(s);
  }
  addEventListener("hashchange", count);

  const API = {
    configured: () => !!endpoint,
    active: () => !!endpoint && !browserSaysNo() && !optedOut(),
    browserSaysNo,
    setCounting(on) {
      on ? localStorage.removeItem(OPT_OUT) : localStorage.setItem(OPT_OUT, "1");
      if (on) start();
    },
    pathOf,
  };
  window.Stats = API;
  start();
})();
