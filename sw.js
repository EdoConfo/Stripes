"use strict";
/* Stripes service worker.
   - Everything the app needs is precached on install, so it opens offline.
   - HTML / navigations: cache-first, refreshed in the background.
   - Other same-origin files: cache-first.
   Bump VERSION (and the ?v= in index.html / ASSETS) whenever assets change. */
const VERSION = "9";
const CACHE = "stripes-" + VERSION;
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/styles.css?v=8",
  "./assets/js/main.js?v=8",
  "./assets/js/brands.js",
  "./assets/js/cfcode.js",
  "./assets/js/codes.js",
  "./assets/js/digital.js",
  "./assets/js/kinds.js",
  "./assets/js/scan.js",
  "./assets/js/store.js",
  "./assets/js/vault.js",
  "./assets/vendor/bwip-js.min.js?v=1",
  "./assets/vendor/zxing.min.js?v=1",
  "./assets/img/icon.svg",
  "./assets/img/icon-192.png",
  "./assets/img/icon-512.png",
  "./assets/img/icon-maskable-512.png",
  "./assets/img/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("stripes-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    // Cache-first: the app opens instantly even offline or on a dead
    // connection; a fresh copy is fetched in the background for next time.
    const refresh = fetch(req).then((res) => {
      if (res.ok && !res.redirected) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put("./index.html", copy));
      }
      return res;
    });
    e.waitUntil(refresh.catch(() => {}));
    e.respondWith(
      caches.match("./index.html", { ignoreSearch: true })
        .then((hit) => hit || caches.match("./", { ignoreSearch: true }))
        .then((hit) => hit || refresh)
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }))
  );
});
