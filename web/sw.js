// Bible Vocab service worker: makes the app installable and usable offline.
// `python scripts/stamp_sw.py` fills in VERSION (a hash of the app files) before each release,
// so installed copies pick up changes.
//
// Two caches (both prefixed: other apps on taylordrummond.org share this origin, so only
// caches that start with "bible-vocab-" are ever touched here):
// - bible-vocab-shell-<VERSION>: the app page, code, styles and icons. Replaced every release.
// - bible-vocab-data: the word lists. Each is requested as <file>?v=<data hash>, so unchanged
//   books stay saved across releases; a changed data set is a new URL, fetched fresh.

const VERSION = "87cb6167d4";
const SHELL_CACHE = `bible-vocab-shell-${VERSION}`;
const DATA_CACHE = "bible-vocab-data";
const SHELL = [
    "./",
    "./index.html",
    "./css/style.css",
    "./js/app.js",
    "./js/data.js",
    "./js/morph.js",
    "./js/srs.js",
    "./js/store.js",
    "./js/support.js",
    "./js/game.js",
    "./js/sync.js",
    "./js/decks.js",
    "./manifest.webmanifest",
    "./icons/favicon.png",
    "./icons/icon-192.png",
    "./icons/icon-512.png",
    "./icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
    event.waitUntil(
        // cache: "reload" skips the browser's own HTTP cache so a release right after a visit
        // can't lock an older file into this release's cache.
        caches.open(SHELL_CACHE)
            .then((cache) => cache.addAll(SHELL.map((u) => new Request(u, { cache: "reload" }))))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys
                .filter((k) => k.startsWith("bible-vocab-shell-") && k !== SHELL_CACHE)
                .map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

async function pruneOldData(version) {
    const cache = await caches.open(DATA_CACHE);
    for (const req of await cache.keys()) {
        const u = new URL(req.url);
        if (u.pathname.endsWith("/books.json")) continue;
        if (u.searchParams.get("v") !== version) await cache.delete(req);
    }
}

self.addEventListener("fetch", (event) => {
    const req = event.request;
    const url = new URL(req.url);
    if (req.method !== "GET" || url.origin !== location.origin) return;

    if (req.mode === "navigate") {
        // Network first, so an online visit always gets the current version; offline, the cached page.
        event.respondWith(
            fetch(req).catch(() => caches.match("./index.html", { ignoreSearch: true, ignoreVary: true }))
        );
        return;
    }

    if (url.pathname.endsWith("/data/books.json")) {
        // The data version list: newest if online, last saved copy if not.
        event.respondWith(
            fetch(req).then(async (res) => {
                if (res.ok) {
                    const copy = res.clone();
                    const cache = await caches.open(DATA_CACHE);
                    await cache.put(req, res.clone());
                    copy.json().then((m) => pruneOldData(m.v)).catch(() => {});
                }
                return res;
            }).catch(() => caches.match(req, { ignoreVary: true }))
        );
        return;
    }

    if (url.pathname.includes("/data/")) {
        // Word lists: matched exactly, version query included.
        event.respondWith(
            caches.open(DATA_CACHE).then(async (cache) => {
                const hit = await cache.match(req, { ignoreVary: true });
                if (hit) return hit;
                const res = await fetch(req);
                if (res.ok) cache.put(req, res.clone());
                return res;
            })
        );
        return;
    }

    event.respondWith(
        caches.open(SHELL_CACHE).then(async (cache) => {
            const hit = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
            if (hit) return hit;
            const res = await fetch(req);
            if (res.ok) cache.put(req, res.clone());
            return res;
        })
    );
});
