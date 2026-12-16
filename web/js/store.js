// All saving goes through this file, so a sync service can be added later without
// touching the cards or screens. Progress lives only on this device (IndexedDB;
// localStorage as a fallback). Every card record carries `updated` (ms), so a sync
// adapter can merge two devices by "latest change wins".
//
// Optional sync (sync.js) watches for changes through two small hooks: Store.onChange
// (cards) and onLocalChange (game, decks, ticked decks). Nothing else needs to know.

import { newCard } from "./srs.js";

const PREFIX = "bv:"; // the app shares an origin with other apps; keep keys prefixed
const DB_NAME = "bible-vocab";
const FORMAT = "bible-vocab-progress";

export const lsGet = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(PREFIX + key)) ?? fallback; } catch { return fallback; }
};
// Records worth syncing carry a "last changed" stamp (bv:mod:<key>), so two devices can tell
// which side changed since they last met.
const SYNCED = new Set(["game", "decks", "selectedDecks"]);
let changeHook = null;
export const onLocalChange = (fn) => { changeHook = fn; };
export const lsMod = (key) => { try { return +localStorage.getItem(PREFIX + "mod:" + key) || 0; } catch { return 0; } };
export const lsSetMod = (key, at) => { try { localStorage.setItem(PREFIX + "mod:" + key, String(at)); } catch { /* private mode */ } };
export const lsSet = (key, value) => {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* private mode */ }
    if (SYNCED.has(key)) {
        lsSetMod(key, Math.max(Date.now(), lsMod(key) + 1)); // never goes backwards, even if the clock was set back
        if (changeHook) changeHook(key);
    }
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
    onChange: null, // (kind, id) after a card is saved or deleted; set by sync.js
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

    /** `quiet` is for sync itself, so a card it brings in is not sent straight back. */
    async putCard(card, quiet = false) {
        const db = await openDb();
        if (!db) {
            const all = fallbackCards();
            all[card.id] = card;
            lsSet("cards", all);
        } else {
            await tx(db, "cards", "readwrite", (s) => { s.put(card); });
        }
        if (!quiet && this.onChange) this.onChange("card", card.id);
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
};
