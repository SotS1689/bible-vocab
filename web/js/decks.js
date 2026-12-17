// Decks: saved sets of word choices (language, passage, frequency limits, quiz type).
// Kept on this device in localStorage ("bv:decks") and included in the backup file.

import { lsGet, lsSet } from "./store.js";

export const DEFAULT_DECK = {
    name: "", lang: "heb", scope: "Gen", from: 1, to: null,
    corpusMin: 1, corpusMax: null,   // times the word is used in the whole Old Testament / New Testament / Vulgate
    passMin: 1, passMax: null,       // times the word is used inside the chosen passage
    mode: "lex", names: false, sure: true, order: "freq", perSession: 10,
};

const makeId = () => "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);


const save = () => lsSet("decks", decks);

const ENUM = (v, list, dflt) => (list.includes(v) ? v : dflt);
const INT = (v, dflt, lo = 1) => (Number.isFinite(+v) ? Math.max(lo, Math.floor(+v)) : dflt);
const clean = (d) => ({
    ...DEFAULT_DECK, ...d,
    // Whitelist every field: a backup file or old storage can hold anything.
    id: /^[\w-]{1,40}$/.test(String(d.id)) ? String(d.id) : makeId(),
    lang: ENUM(d.lang, ["heb", "grk", "lat"], "heb"),
    scope: /^([A-Za-z0-9]{2,4}|all)$/.test(String(d.scope)) ? String(d.scope) : "all",
    from: INT(d.from, 1), to: d.to == null ? null : INT(d.to, null),
    mode: ENUM(d.mode, ["lex", "form"], "lex"), order: ENUM(d.order, ["freq", "text"], "freq"),
    perSession: ENUM(+d.perSession, [5, 10, 15, 20, 30, 50], 10), names: d.names === true, sure: d.sure !== false,
    created: INT(d.created, Date.now(), 0),
    name: String(d.name || "").slice(0, 60),
    corpusMin: Math.max(1, Math.floor(+d.corpusMin) || 1), passMin: Math.max(1, Math.floor(+d.passMin) || 1),
    corpusMax: d.corpusMax == null || d.corpusMax === "" ? null : Math.max(1, Math.floor(+d.corpusMax) || 1),
    passMax: d.passMax == null || d.passMax === "" ? null : Math.max(1, Math.floor(+d.passMax) || 1),
});

let decks = lsGet("decks", null);
if (!Array.isArray(decks)) decks = []; // no starter decks
else decks = decks.filter((d) => d && typeof d === "object").map((d) => clean(d));
export const Decks = {
    all() { return decks; },
    get(id) { return decks.find((d) => d.id === id) || null; },
    blank(lang = "heb", scope = "Gen") { return { ...DEFAULT_DECK, lang, scope, id: makeId(), created: Date.now() }; },
    put(deck) {
        const d = clean(deck);
        const i = decks.findIndex((x) => x.id === d.id);
        if (i >= 0) decks[i] = d; else decks.push(d);
        save();
        return d;
    },
    remove(id) { decks = decks.filter((d) => d.id !== id); save(); },
    /** Sync: take another device's list as it is (cleaned like anything read from storage). */
    replaceAll(list) {
        if (!Array.isArray(list)) return;
        decks = list.filter((d) => d && typeof d === "object").map((d) => clean(d));
        save();
    },
    /** Backup merge: add decks that are not here yet. */
    importAll(list) {
        if (!Array.isArray(list)) return 0;
        let n = 0;
        for (const d of list) {
            if (d && typeof d.id === "string" && !this.get(d.id)) { decks.push(clean(d)); n++; }
        }
        if (n) save();
        return n;
    },
    /** Ticked decks on the home screen; all of them until the user chooses. */
    selected() {
        const saved = lsGet("selectedDecks", null);
        return saved === null ? decks.map((d) => d.id) : saved.filter((id) => decks.some((d) => d.id === id));
    },
    setSelected(ids) { lsSet("selectedDecks", ids); },
    /** The ticked decks as stored (null = never chosen), for sync. */
    selectedRaw() { return lsGet("selectedDecks", null); },
};
