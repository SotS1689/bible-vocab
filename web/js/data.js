// Loads the word lists and works out which cards a study choice produces.
// Occurrence rows in data/<lang>/<Book>.json: [chapter, verse, lexemeIndex, formAsWritten, englishInContext, grammarCode]
// (lexemeIndex -1 = a word that is not vocabulary, such as "in him"; it only fills out the verse text.)
// Dictionary rows in data/<lang>.lex.json: { k key, l lemma, g gloss, p part of speech, pn proper name, a Aramaic, c count in whole corpus, r first reference }

export const Data = {
    base: "./data/",
    version: "",
    books: [],
    fetchJson: async (url) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
    },
    _lex: {},
    _books: new Map(),
    _urls: new Set(), // every file loaded so far, so it can be re-requested once the service worker is in charge

    async init() {
        const meta = await this._get("books.json", false);
        this.version = meta.v;
        this.books = meta.books;
    },

    async _get(path, versioned = true) {
        const url = this.base + path + (versioned && this.version ? "?v=" + this.version : "");
        this._urls.add(url);
        try {
            return await this.fetchJson(url);
        } catch (e) {
            const err = new Error(e instanceof TypeError || navigator.onLine === false
                ? "Couldn't reach the word list. If you're offline, this part of the Bible isn't saved on this device yet; connect once to download it."
                : "Couldn't load the word list (" + e.message + "). Please try again.");
            err.cause = e;
            throw err;
        }
    },

    booksFor(lang) { return this.books.filter((b) => b.lang === lang); },
    bookInfo(code) { return this.books.find((b) => b.id === code); },

    async lexicon(lang) {
        if (!this._lex[lang]) this._lex[lang] = await this._get(lang + ".lex.json");
        return this._lex[lang];
    },

    /** The words of one book, with a verse index for quick lookup. */
    async book(lang, code) {
        const key = lang + "/" + code;
        if (!this._books.has(key)) {
            const words = await this._get(key + ".json");
            const verses = new Map();
            let start = 0;
            for (let i = 1; i <= words.length; i++) {
                if (i === words.length || words[i][0] !== words[start][0] || words[i][1] !== words[start][1]) {
                    verses.set(words[start][0] * 1000 + words[start][1], [start, i]);
                    start = i;
                }
            }
            this._books.set(key, { words, verses });
        }
        return this._books.get(key);
    },

    /** Files loaded before the service worker took over were never saved for offline use; request them again. */
    recache() {
        for (const url of this._urls) fetch(url).then((r) => r.arrayBuffer()).catch(() => {});
    },

    /** Saves every file for a language on this device (through the service worker's cache) for offline use. */
    async saveForOffline(lang, onProgress) {
        const list = this.booksFor(lang);
        const files = [lang + ".lex.json", ...list.map((b) => `${lang}/${b.id}.json`)];
        for (let i = 0; i < files.length; i++) {
            onProgress && onProgress(i, files.length, i === 0 ? "dictionary" : list[i - 1].name);
            const url = this.base + files[i] + "?v=" + this.version;
            this._urls.add(url);
            let res;
            try { res = await fetch(url); } catch (e) { throw new Error("Couldn't reach the word lists. Check your connection and try again."); }
            if (!res.ok) throw new Error("Couldn't download " + files[i] + " (HTTP " + res.status + ").");
            await res.arrayBuffer();
        }
        onProgress && onProgress(files.length, files.length, "");
    },
};

export function refText(code, ch, v) {
    const b = Data.bookInfo(code);
    return `${b ? b.name : code} ${ch}:${v}`;
}

export function passageLabel(cfg) {
    if (cfg.scope === "all") return { heb: "the whole Old Testament", grk: "the whole New Testament", lat: "the whole Vulgate" }[cfg.lang];
    const b = Data.bookInfo(cfg.scope);
    const n = b.chapters.length;
    const from = cfg.from || 1;
    const to = cfg.to || n;
    if (from === 1 && to === n) return b.name;
    return from === to ? `${b.name} ${from}` : `${b.name} ${from}–${to}`;
}

export function cardId(lang, lex, form) {
    return form === undefined ? `${lang}:${lex.k}` : `${lang}:${lex.k}|${form}`;
}

/**
 * cfg: { lang, scope: "all" | bookCode, from, to,
 *        corpusMin, corpusMax|null   (uses in the whole testament),
 *        passMin, passMax|null       (uses inside the chosen passage; ignored for "all"),
 *        mode: "lex" | "form", names: bool, sure: bool (Latin: skip Latin words not reviewed (v=0)), order: "freq" | "text" }
 * Returns an array of card descriptions, in study order.
 */
export async function buildSelection(cfg, onProgress) {
    const lang = cfg.lang;
    const lex = await Data.lexicon(lang);
    const cMin = Math.max(1, cfg.corpusMin || 1);
    const cMax = cfg.corpusMax == null ? Infinity : cfg.corpusMax;
    const pMin = Math.max(1, cfg.passMin || 1);
    const pMax = cfg.passMax == null ? Infinity : cfg.passMax;
    const cards = [];

    // Shortcut: whole testament, dictionary form, whole-corpus counts -> no need to read every book.
    if (cfg.scope === "all" && cfg.mode === "lex") {
        lex.forEach((l, i) => {
            if (l.pn && !cfg.names) return;
            if (cfg.sure !== false && l.v === 0) return; // Latin: only words whose meaning was checked
            if (l.c < cMin || l.c > cMax) return; // whole testament: the passage is the corpus
            cards.push({
                id: cardId(lang, l), lang, lexIdx: i, lex: l, corpusFreq: l.c, passFreq: l.c,
                occ: { book: l.r[0], ch: l.r[1], v: l.r[2], idx: -1 }, first: i,
            });
        });
        return orderCards(cards, cfg);
    }

    const codes = cfg.scope === "all" ? Data.booksFor(lang).map((b) => b.id) : [cfg.scope];
    const passCount = new Map();
    const formCards = new Map();
    let order = 0;
    for (let bi = 0; bi < codes.length; bi++) {
        onProgress && onProgress(bi, codes.length, Data.bookInfo(codes[bi]).name);
        const bk = await Data.book(lang, codes[bi]);
        const from = cfg.scope === "all" ? 1 : cfg.from || 1;
        const to = cfg.scope === "all" ? 9999 : cfg.to || 9999;
        for (let i = 0; i < bk.words.length; i++) {
            const w = bk.words[i];
            if (w[0] < from || w[0] > to || w[2] < 0) continue;
            passCount.set(w[2], (passCount.get(w[2]) || 0) + 1);
            const id = cfg.mode === "form" ? cardId(lang, lex[w[2]], w[3]) : cardId(lang, lex[w[2]]);
            const have = formCards.get(id);
            if (have) { have.formFreq++; continue; }
            formCards.set(id, {
                id, lang, lexIdx: w[2], lex: lex[w[2]], form: cfg.mode === "form" ? w[3] : undefined,
                eng: w[4], gram: w[5], formFreq: 1, first: order++,
                occ: { book: codes[bi], ch: w[0], v: w[1], idx: i },
            });
        }
    }
    onProgress && onProgress(codes.length, codes.length, "");
    for (const c of formCards.values()) {
        c.corpusFreq = c.lex.c;
        c.passFreq = passCount.get(c.lexIdx);
        if (c.lex.pn && !cfg.names) continue;
        if (cfg.sure !== false && c.lex.v === 0) continue;
        if (c.corpusFreq < cMin || c.corpusFreq > cMax) continue;
        if (cfg.scope !== "all" && (c.passFreq < pMin || c.passFreq > pMax)) continue;
        cards.push(c);
    }
    return orderCards(cards, cfg);
}

function orderCards(cards, cfg) {
    const f = (c) => (cfg.scope === "all" ? c.corpusFreq : c.passFreq);
    if (cfg.order === "text") cards.sort((a, b) => a.first - b.first);
    else cards.sort((a, b) => f(b) - f(a) || a.first - b.first);
    return cards;
}

/**
 * The verse a card's example comes from, as pieces: [{ t: text, hl: bool }].
 * In dictionary mode every form of the same word is highlighted; in form mode only that one.
 */
export async function exampleVerse(card) {
    const bk = await Data.book(card.lang, card.occ.book);
    const range = bk.verses.get(card.occ.ch * 1000 + card.occ.v);
    if (!range) return [];
    const out = [];
    for (let i = range[0]; i < range[1]; i++) {
        const w = bk.words[i];
        const hl = card.form !== undefined ? i === card.occ.idx : w[2] === card.lexIdx;
        out.push({ t: w[3], hl });
    }
    return out;
}

/** For a dictionary-mode card from the shortcut path, find its occurrence of the word (index) is not needed: all forms highlight. */
