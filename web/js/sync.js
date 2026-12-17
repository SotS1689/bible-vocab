// Optional sync: sign in with Google and your cards, points, streak and decks follow you
// between devices. Signed out, nothing here runs and nothing leaves the device.
//
// In the cloud (Firestore, free plan), per person, and only readable by that person:
//   users/<uid>/cards/<card id>   one study record per card (+ t = when it reached the cloud)
//   users/<uid>/meta/state        { gameJson, decksJson, selectedJson, at: { game, decks, selected },
//                                   cleared: <ms> }
// Cards merge one by one ("latest change wins"). Points and streaks keep the larger
// counts; deck lists and ticked decks take whichever side changed last (a union if both did).
// Each sync reads only the cards that arrived since the last one.

import { Store, lsMod, lsSetMod, onLocalChange } from "./store.js";
import { newCard } from "./srs.js";
import { Game } from "./game.js";
import { Decks } from "./decks.js";

const ACCOUNT = "bv:syncAccount"; // { uid, name, email } while signed in
const metaKey = (uid) => `bv:syncMeta:${uid}`;
const SDK = "https://www.gstatic.com/firebasejs/11.10.0/";
const CONFIG = {
    apiKey: "AIzaSyDjeojAXnks6P5TKGXewKPsXooSph6Awlk", // identifies the project; it is not a secret
    authDomain: "bible-vocab-b436b.firebaseapp.com",
    projectId: "bible-vocab-b436b",
    storageBucket: "bible-vocab-b436b.firebasestorage.app",
    messagingSenderId: "689344207431",
    appId: "1:689344207431:web:c0d374d92331ba25b1af62",
};

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };
const drop = (key) => { try { localStorage.removeItem(key); } catch { /* nothing to drop */ } };

/** The signed-in account ({ uid, name, email }), or null. */
export const account = () => {
    const a = read(ACCOUNT, null);
    return a && typeof a.uid === "string" && a.uid ? a : null;
};

// ---- What is trusted from the cloud -------------------------------------------------

const num = (v, dflt, lo = 0, hi = 1e15) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : dflt);
const validId = (id) => typeof id === "string" && id.length <= 300 && /^(heb|grk|lat):[^/\s]/.test(id);
const docId = (id) => encodeURIComponent(id);
/** A card record, rebuilt field by field, so odd data in the cloud can't do harm. */
function cleanCard(id, d) {
    return {
        id,
        ease: num(d.ease, 2.5, 1.3, 3), interval: num(d.interval, 0, 0, 36500), due: num(d.due, 0),
        reps: Math.floor(num(d.reps, 0, 0, 1e6)), lapses: Math.floor(num(d.lapses, 0, 0, 1e6)),
        seen: num(d.seen, 0), updated: num(d.updated, 0),
    };
}
const cardFields = (c) => ({ id: c.id, ease: c.ease, interval: c.interval, due: c.due, reps: c.reps, lapses: c.lapses, seen: c.seen || 0, updated: c.updated || 0 });
const parse = (json) => { try { return typeof json === "string" ? JSON.parse(json) : null; } catch { return null; } };

// ---- The cloud (Firebase), loaded only when someone is signed in or signing in ----------

let fb = null;
async function loadFirebase() {
    if (fb) return fb;
    const [app, auth, fs] = await Promise.all([
        import(SDK + "firebase-app.js"), import(SDK + "firebase-auth.js"), import(SDK + "firebase-firestore.js"),
    ]);
    const a = app.initializeApp(CONFIG);
    fb = { auth, fs, authInst: auth.getAuth(a), db: fs.getFirestore(a) };
    return fb;
}
const who = (u) => ({ uid: u.uid, name: u.displayName ?? "", email: u.email ?? "" });
const chunks = (list, n = 400) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

const firebaseProvider = {
    preload() { return loadFirebase().then(() => true, () => false); },
    async signIn() {
        const f = await loadFirebase();
        const p = new f.auth.GoogleAuthProvider();
        p.setCustomParameters({ prompt: "select_account" });
        return who((await f.auth.signInWithPopup(f.authInst, p)).user);
    },
    async restore() {
        const f = await loadFirebase();
        await f.authInst.authStateReady();
        return f.authInst.currentUser ? who(f.authInst.currentUser) : null;
    },
    async signOut() {
        const f = await loadFirebase();
        await f.auth.signOut(f.authInst);
    },
    /** Signs in again (a popup), then removes the sign-in record itself. */
    async deleteAccount() {
        const f = await loadFirebase();
        const p = new f.auth.GoogleAuthProvider();
        p.setCustomParameters({ prompt: "select_account" });
        await f.auth.reauthenticateWithPopup(f.authInst.currentUser, p);
    },
    async finishDeleteAccount() {
        const f = await loadFirebase();
        await f.auth.deleteUser(f.authInst.currentUser);
    },
    async backend(uid) {
        const f = await loadFirebase();
        const { fs, db } = f;
        const metaRef = fs.doc(db, "users", uid, "meta", "state");
        const cards = fs.collection(db, "users", uid, "cards");
        return {
            async getMeta() { const s = await fs.getDoc(metaRef); return s.exists() ? s.data() : null; },
            async setMeta(patch) { await fs.setDoc(metaRef, { ...patch, t: fs.serverTimestamp() }, { merge: true }); },
            async pullCards(sinceMs) {
                const q = sinceMs ? fs.query(cards, fs.where("t", ">", fs.Timestamp.fromMillis(sinceMs)), fs.orderBy("t")) : fs.query(cards);
                const snap = await fs.getDocs(q);
                return snap.docs.map((d) => ({ docId: d.id, data: d.data(), t: d.data().t?.toMillis?.() || 0 }));
            },
            async pushCards(list) {
                for (const part of chunks(list)) {
                    const batch = fs.writeBatch(db);
                    part.forEach((c) => batch.set(fs.doc(cards, docId(c.id)), { ...cardFields(c), t: fs.serverTimestamp() }));
                    await batch.commit();
                }
            },
            async deleteAllCards() {
                const snap = await fs.getDocs(cards);
                for (const part of chunks(snap.docs)) {
                    const batch = fs.writeBatch(db);
                    part.forEach((d) => batch.delete(d.ref));
                    await batch.commit();
                }
            },
            async deleteMeta() { await fs.deleteDoc(metaRef); },
        };
    },
};
let provider = firebaseProvider; // a test can swap in a stand-in

// ---- Status the screens can show ----------------------------------------------------

// "idle" (signed out) | "syncing" | "synced" | "offline" | "error"
let status = "idle";
let lastError = "";
const listeners = new Set();
export const syncStatus = () => ({ account: account(), status, lastError, lastRun: meta?.lastRun || 0 });
/** `fn({ account, status, lastRun, changed })` whenever the status changes; `changed` when this device's data changed. */
export function onSync(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = (changed = false) => listeners.forEach((fn) => { try { fn({ ...syncStatus(), changed }); } catch { /* a screen's problem */ } });

// ---- Bookkeeping kept per signed-in person, on this device ----------------------------

let meta = null;
const blankMeta = () => ({ synced: false, lastT: 0, lastRun: 0, cleared: null, clearPending: false, seen: {}, pushed: {}, dirty: [] });
function loadMeta(uid) {
    const m = { ...blankMeta(), ...read(metaKey(uid), {}) };
    m.dirty = Array.isArray(m.dirty) ? m.dirty : [];
    return m;
}
const saveMeta = () => { const a = account(); if (a && meta) write(metaKey(a.uid), meta); };
function ensureMeta() {
    const a = account();
    if (!a) { meta = null; return null; }
    if (!meta || meta.uid !== a.uid) { meta = loadMeta(a.uid); meta.uid = a.uid; }
    return meta;
}

let again = false; // a change came in during a sync: go round once more
let applying = false; // true while sync itself is saving, so its own changes aren't sent back
let timer = null;
const later = (ms = 10000) => { clearTimeout(timer); timer = setTimeout(() => { syncNow().catch(() => {}); }, ms); };

Store.onChange = (kind, id) => { // sync's own card writes are quiet, so anything here is the user's
    if (!account()) return;
    ensureMeta();
    if (kind === "card" && !meta.dirty.includes(id)) meta.dirty.push(id);
    saveMeta();
    later();
};
onLocalChange(() => { if (!account()) return; if (applying) again = true; else later(); });

/** Erase all progress was chosen here: clear the cloud copy too (and so the other devices). */
export function erased() {
    if (!account()) return;
    ensureMeta();
    meta.clearPending = true;
    meta.dirty = [];
    saveMeta();
    later(500);
}

// ---- One round of syncing -------------------------------------------------------------

const KEYS = [
    { key: "game", field: "gameJson" },
    { key: "decks", field: "decksJson" },
    { key: "selectedDecks", field: "selectedJson" },
];
const atName = (key) => (key === "selectedDecks" ? "selected" : key);
const localJson = (key) => {
    if (key === "game") return Game.exportData() && lsMod("game") ? JSON.stringify(Game.exportData()) : null;
    if (key === "decks") return lsMod("decks") ? JSON.stringify(Decks.all()) : null;
    const raw = Decks.selectedRaw();
    return raw === null ? null : JSON.stringify(raw);
};

async function applyRemote(key, value, conflict, remoteAt) {
    if (key === "game") {
        // The larger counts and every badge from both; the daily goal follows whoever changed it last
        Game.importData(value, { keepGoal: conflict && lsMod("game") > remoteAt });
    } else if (key === "decks") {
        if (!Array.isArray(value)) return false;
        if (conflict) Decks.importAll(value); else Decks.replaceAll(value);
    } else {
        if (!Array.isArray(value)) return false;
        if (conflict && lsMod("selectedDecks") > remoteAt) return true;
        Decks.setSelected(value.filter((id) => typeof id === "string").slice(0, 500));
    }
    return true;
}

async function runOnce() {
    const acc = account();
    if (!acc) return false;
    const m = ensureMeta();
    const be = await provider.backend(acc.uid);
    let changed = false;
    let rm = await be.getMeta();
    applying = true;
    try {
        // 1. "Erase all my progress", here or on another device
        if (m.clearPending) {
            await be.deleteAllCards();
            const ts = Math.max(Date.now(), (rm?.cleared || 0) + 1);
            await be.setMeta({ cleared: ts, gameJson: null, at: { game: ts } });
            rm = { ...(rm || {}), cleared: ts, gameJson: null, at: { ...(rm?.at || {}), game: ts } };
            m.cleared = ts; m.clearPending = false; m.dirty = []; m.lastT = 0; m.synced = true;
            m.seen.game = ts; m.pushed.game = lsMod("game");
        } else if (rm?.cleared) {
            if (m.cleared === null) m.cleared = rm.cleared; // first time here: take the account's history, don't wipe this device
            else if (rm.cleared > m.cleared) {
                await Store.clearAll();
                Game.reset();
                m.cleared = rm.cleared; m.dirty = []; m.lastT = 0; m.synced = false;
                m.seen.game = rm.at?.game || rm.cleared; m.pushed.game = lsMod("game");
                changed = true;
            }
        }

        // 2. Cards that arrived in the cloud since last time
        const docs = await be.pullCards(m.lastT ? Math.max(0, m.lastT - 5000) : 0);
        const remote = new Map();
        let maxT = m.lastT || 0;
        const incoming = [];
        for (const { docId: did, data, t } of docs) {
            const id = data?.id;
            if (!validId(id) || docId(id) !== did) continue;
            remote.set(id, cleanCard(id, data));
            incoming.push(id);
            maxT = Math.max(maxT, t || 0);
        }
        if (incoming.length) {
            const have = await Store.getCards(incoming);
            for (const id of incoming) {
                const rc = remote.get(id), lc = have.get(id);
                if (!lc || rc.updated > (lc.updated || 0)) { await Store.putCard({ ...newCard(id), ...rc }, true); changed = true; }
            }
        }

        // 3. Cards changed here (all of them the first time, to catch up)
        let toPush = [];
        const snapshot = [...m.dirty];
        if (!m.synced) {
            toPush = (await Store.allCards()).filter((c) => validId(c.id) && (!remote.has(c.id) || (c.updated || 0) > remote.get(c.id).updated));
            m.dirty = [];
        } else if (snapshot.length) {
            toPush = [...(await Store.getCards(snapshot)).values()].filter((c) => validId(c.id));
            m.dirty = m.dirty.filter((id) => !snapshot.includes(id));
        }
        try {
            if (toPush.length) await be.pushCards(toPush);
        } catch (e) {
            m.dirty = [...new Set([...m.dirty, ...toPush.map((c) => c.id)])]; // try again next time
            throw e;
        }

        // 4. Points and streak, decks, ticked decks
        const patch = {}, patchAt = {};
        for (const { key, field } of KEYS) {
            const rAt = rm?.at?.[atName(key)] || 0;
            const value = parse(rm?.[field]);
            const localChanged = lsMod(key) > (m.pushed[key] || 0);
            const remoteChanged = rAt > (m.seen[key] || 0);
            if (remoteChanged && value !== null) {
                if (await applyRemote(key, value, localChanged, rAt)) {
                    changed = true;
                    if (!localChanged) { lsSetMod(key, rAt); m.pushed[key] = rAt; }
                }
            }
            if (remoteChanged) m.seen[key] = rAt;
            if (lsMod(key) > (m.pushed[key] || 0)) {
                const json = localJson(key);
                if (json !== null) {
                    const now = Math.max(Date.now(), rAt + 1);
                    patch[field] = json; patchAt[atName(key)] = now;
                    lsSetMod(key, now); m.pushed[key] = now; m.seen[key] = now;
                }
            }
        }
        if (Object.keys(patch).length) await be.setMeta({ ...patch, at: patchAt });

        if (m.cleared === null) m.cleared = rm?.cleared || 0;
        m.lastT = maxT; m.synced = true; m.lastRun = Date.now();
    } finally {
        applying = false;
        saveMeta();
    }
    return changed;
}

let running = null;
let deleting = false;
/** Syncs now (or once the sync already under way ends). Resolves true if this device's data changed. */
export function syncNow() {
    if (!account() || deleting) return Promise.resolve(false);
    if (running) { again = true; return running; }
    clearTimeout(timer);
    status = "syncing";
    emit();
    running = (async () => {
        let changed = false;
        try {
            if (typeof navigator !== "undefined" && navigator.onLine === false) throw Object.assign(new Error("offline"), { code: "offline" });
            changed = await runOnce();
            status = "synced"; lastError = "";
        } catch (e) {
            const code = String(e?.code || "");
            const offline = code === "offline" || code === "unavailable" || code.includes("network") || (typeof navigator !== "undefined" && navigator.onLine === false);
            status = offline ? "offline" : "error";
            lastError = offline ? "" : (code === "permission-denied" ? "The cloud refused the request. Try signing out and in again." : "Sync didn't work this time. It will try again.");
            if (!offline && code === "permission-denied") console.warn("Sync:", e);
        } finally {
            running = null;
            emit(changed);
            if (again) { again = false; later(500); }
        }
        return changed;
    })();
    return running;
}

// ---- Signing in and out --------------------------------------------------------------

/** Loads the sign-in code ahead of time, so the popup can open right when the button is pressed. */
export const preload = () => (provider.preload ? provider.preload() : Promise.resolve(true));

/** Opens Google's sign-in. Resolves true once signed in, false if it was closed or blocked (see `lastError`). */
export async function signIn() {
    lastError = "";
    try {
        const user = await provider.signIn();
        write(ACCOUNT, { uid: user.uid, name: user.name, email: user.email });
        meta = null;
        drop(metaKey(user.uid)); // a fresh start on this device: compare everything once
        ensureMeta();
    } catch (e) {
        const code = String(e?.code || "");
        if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return false;
        status = account() ? status : "idle";
        lastError = code === "auth/popup-blocked"
            ? "Your browser blocked the sign-in window. Allow pop-ups for this site and try again."
            : (code === "auth/network-request-failed" || navigator.onLine === false)
                ? "You seem to be offline. Try again when you're connected."
                : "Sign-in didn't work. Please try again.";
        emit();
        return false;
    }
    await syncNow();
    return true;
}

/** Signs out. Everything stays on this device. */
export async function signOut() {
    clearTimeout(timer);
    if (meta?.clearPending) await syncNow().catch(() => {}); // finish an erase first, or it could come back
    try { await provider.signOut(); } catch { /* signed out here either way */ }
    const a = account();
    if (a) drop(metaKey(a.uid));
    drop(ACCOUNT);
    meta = null;
    status = "idle"; lastError = "";
    emit();
}

/** Removes the synced copy (and the sign-in record) from the cloud, then signs out. Progress on this device stays. */
export async function deleteCloud() {
    const a = account();
    if (!a) return false;
    lastError = "";
    deleting = true;
    clearTimeout(timer);
    try {
        if (provider.deleteAccount) await provider.deleteAccount(); // a fresh sign-in first, as Google requires
        const be = await provider.backend(a.uid);
        await be.deleteAllCards();
        await be.deleteMeta();
        if (provider.finishDeleteAccount) await provider.finishDeleteAccount();
    } catch (e) {
        deleting = false;
        const code = String(e?.code || "");
        if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return false;
        drop(metaKey(a.uid)); meta = null; // part may be gone from the cloud: compare everything next time
        lastError = code === "auth/popup-blocked"
            ? "Your browser blocked the sign-in window. Allow pop-ups for this site and try again."
            : "Couldn't remove the synced data just now. Nothing was changed on this device; please try again.";
        emit();
        return false;
    }
    deleting = false;
    await signOut();
    return true;
}

/** At start-up: if this device was signed in, check it still is, then catch up. */
export async function init() {
    const a = account();
    if (!a) return;
    ensureMeta();
    window.addEventListener("online", () => { if (account()) later(500); });
    document.addEventListener("visibilitychange", () => {
        if (!account()) return;
        if (document.visibilityState === "hidden" && meta && (meta.dirty.length || timer)) later(0); // leaving: send what is waiting
        else if (document.visibilityState === "visible" && Date.now() - (meta?.lastRun || 0) > 60000) later(500);
    });
    status = "syncing";
    emit();
    try {
        const user = await provider.restore();
        if (!user || user.uid !== a.uid) { await signOut(); return; }
    } catch {
        status = navigator.onLine === false ? "offline" : "idle";
        emit();
        return; // offline: stay signed in, try again later
    }
    syncNow().catch(() => {});
}

/** For tests only: swap the cloud for a stand-in. */
export const _test = { setProvider(p) { provider = p; }, resetMeta() { meta = null; } };
