/* Offline helper. Always asks the network first, so visitors get the latest prices and code; if the
   network is down it serves the last copy it saw, so the app still opens (with yesterday's data). */
const CACHE = "stockscope-v18";
const SHELL = ["./", "index.html", "css/style.css", "manifest.webmanifest", "icons/icon-192.png",
  "js/format.js", "js/glossary.js", "js/search.js", "js/verdict.js", "js/charts.js", "js/pricechart.js", "vendor/lightweight-charts/lightweight-charts.standalone.production.js", "js/content.js", "js/stats.js", "js/prefs.js", "js/galaxy.js", "js/importer.js", "js/live.js", "js/story.js", "vendor/fonts/newsreader-latin-headings.woff2", "vendor/fonts/libre-franklin-latin-wght-normal.woff2",
  "js/portfolio.js", "js/compare.js", "js/alerts.js", "js/topfunds.js", "js/congress.js", "js/app.js", "data/summary.json"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;   // spreadsheets etc. go straight out
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === "navigate" ? caches.match("index.html") : undefined))
    .then((hit) => hit || new Response("Offline and not saved yet.", { status: 503, headers: { "Content-Type": "text/plain" } }))));
});
