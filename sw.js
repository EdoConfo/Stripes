"use strict";
/* Stripes service worker.
   - Everything the app needs is precached on install, so it opens offline.
   - HTML / navigations: cache-first. Updates arrive only as a whole new version.
   - Other same-origin files: cache-first.
   Bump VERSION (and the ?v= in index.html / ASSETS) whenever assets change. */
const VERSION = "14";
const CACHE = "stripes-" + VERSION;
// Text reader: large and never changing, so it outlives the versions.
const READER_CACHE = "stripes-reader-7", READER_DIR = "/assets/vendor/tesseract-7/";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/styles.css?v=10",
  "./assets/js/main.js?v=13",
  "./assets/js/brands.js",
  "./assets/js/cfcode.js",
  "./assets/js/codes.js",
  "./assets/js/digital.js",
  "./assets/js/idcard.js",
  "./assets/js/kinds.js",
  "./assets/js/ocr.js",
  "./assets/js/scan.js",
  "./assets/js/store.js",
  "./assets/js/vault.js",
  "./assets/js/words.js",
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
      .then((c) => Promise.all(ASSETS.map(async (u) => {
        // The host may keep serving old files for minutes: a query it has never
        // seen forces the new ones, so a version is never a mix of two.
        const res = await fetch(u + (u.includes("?") ? "&" : "?") + "sw=" + VERSION, { cache: "reload" });
        if (!res.ok) throw new Error(u + " " + res.status);
        await c.put(u, res);
      })))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("stripes-") && k !== CACHE && k !== READER_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    // Cache-first: the app opens instantly even offline or on a dead connection.
    e.respondWith(
      caches.match("./index.html", { ignoreSearch: true })
        .then((hit) => hit || caches.match("./", { ignoreSearch: true }))
        .then((hit) => hit || fetch(req))
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(url.pathname.includes(READER_DIR) ? READER_CACHE : CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }))
  );
});
