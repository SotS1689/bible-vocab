// All saving goes through this file, so a sync service can be added later without
// touching the cards or screens. Progress lives only on this device (IndexedDB;
// localStorage as a fallback). Every card record carries `updated` (ms), so a sync
// adapter can merge two devices by "latest change wins".
//
// To add sync later: set Store.sync = { pull(sinceMs) -> cards[], push(cards[]) } and
// call Store.runSync(). Nothing else in the app needs to change.

import { newCard } from "./srs.js";

const PREFIX = "bv:"; // the app shares an origin with other apps; keep keys prefixed
const DB_NAME = "bible-vocab";
const FORMAT = "bible-vocab-progress";

export const lsGet = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(PREFIX + key)) ?? fallback; } catch { return fallback; }
};
export const lsSet = (key, value) => {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* private mode */ }
};

let dbPromise = null;
function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
        if (!("indexedDB" in window)) return resolve(null);
        try {
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                db.createObjectStore("cards", { keyPath: "id" });
                db.createObjectStore("meta", { keyPath: "key" });
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
            req.onblocked = () => resolve(null);
        } catch { resolve(null); }
    });
    return dbPromise;
}

const tx = (db, store, mode, fn) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
});

// Fallback when IndexedDB is unavailable: one JSON blob in localStorage.
const fallbackCards = () => lsGet("cards", {});

export const Store = {
    sync: null, // { pull(sinceMs), push(cards) } -- see top of file
    persistent: true,

    async init() {
        const db = await openDb();
        this.persistent = !!db;
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    },

    async getCards(ids) {
        const db = await openDb();
        const out = new Map();
        if (!db) {
            const all = fallbackCards();
            ids.forEach((id) => { if (all[id]) out.set(id, all[id]); });
            return out;
        }
        await new Promise((resolve, reject) => {
            const t = db.transaction("cards", "readonly");
            const s = t.objectStore("cards");
            ids.forEach((id) => {
                const r = s.get(id);
                r.onsuccess = () => { if (r.result) out.set(id, r.result); };
            });
            t.oncomplete = resolve;
            t.onerror = () => reject(t.error);
        });
        return out;
    },

    async getCard(id) {
        return (await this.getCards([id])).get(id) || newCard(id);
    },

    async allCards() {
        const db = await openDb();
        if (!db) return Object.values(fallbackCards());
        return (await tx(db, "cards", "readonly", (s) => s.getAll())) || [];
    },

    async putCard(card) {
        const db = await openDb();
        if (!db) {
            const all = fallbackCards();
            all[card.id] = card;
            lsSet("cards", all);
            return;
        }
        await tx(db, "cards", "readwrite", (s) => { s.put(card); });
    },

    async deleteCard(id) {
        const db = await openDb();
        if (!db) {
            const all = fallbackCards();
            delete all[id];
            lsSet("cards", all);
            return;
        }
        await tx(db, "cards", "readwrite", (s) => { s.delete(id); });
    },

    async clearAll() {
        const db = await openDb();
        if (!db) { lsSet("cards", {}); return; }
        await tx(db, "cards", "readwrite", (s) => { s.clear(); });
    },

    /** A plain object the user can save as a file. */
    async exportAll() {
        return {
            format: FORMAT,
            version: 1,
            exportedAt: new Date().toISOString(),
            settings: lsGet("settings", {}),
            cards: await this.allCards(),
        };
    },

    /** Merge a backup in: for a card present in both, the later `updated` wins. Returns the number of cards taken. */
    async importAll(data) {
        if (!data || data.format !== FORMAT || !Array.isArray(data.cards)) {
            throw new Error("This file is not a Bible Vocab backup.");
        }
        const current = new Map((await this.allCards()).map((c) => [c.id, c]));
        let taken = 0;
        for (const c of data.cards) {
            if (!c || typeof c.id !== "string") continue;
            const have = current.get(c.id);
            if (!have || (c.updated || 0) > (have.updated || 0)) {
                await this.putCard({ ...newCard(c.id), ...c });
                taken++;
            }
        }
        if (data.settings && !localStorage.getItem(PREFIX + "settings")) lsSet("settings", data.settings);
        return taken;
    },

    /** Not used yet. Pull newer cards from a sync service, merge, then push local changes. */
    async runSync() {
        if (!this.sync) return;
        const since = lsGet("lastSync", 0);
        const remote = await this.sync.pull(since);
        for (const c of remote) {
            const have = await this.getCard(c.id);
            if ((c.updated || 0) > (have.updated || 0)) await this.putCard(c);
        }
        const local = (await this.allCards()).filter((c) => (c.updated || 0) > since);
        if (local.length) await this.sync.push(local);
        lsSet("lastSync", Date.now());
    },
};
