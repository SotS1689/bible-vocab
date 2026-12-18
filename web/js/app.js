import { Data, buildSelection, exampleVerse, passageLabel, refText } from "./data.js";
import { Store, lsGet, lsSet } from "./store.js";
import { grade, isDue, stage, newCard } from "./srs.js";
import { decode, posLabel } from "./morph.js";
import { initSupport, track } from "./support.js";
import { Decks } from "./decks.js";
import { Game, BADGES, GOAL_CHOICES, levelTitle, levelStart, XP_KNOWN } from "./game.js";
import * as Sync from "./sync.js";

const app = document.getElementById("app");
// Latin cards: a pre-filled GitHub issue form (nothing is sent from the app itself).
const reportUrl = (c) => "https://github.com/SotS1689/bible-vocab/issues/new?title=" + encodeURIComponent("Latin card: " + c.lex.l + " (" + c.lex.g + ")") +
    "&body=" + encodeURIComponent("Word: " + c.lex.l + "\nMeaning shown: " + c.lex.g + "\nForm seen: " + (c.form || "") + "\n\nWhat is wrong, and what should it say?\n");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n).toLocaleString("en-US");
const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many || one + "s"}`;
const $ = (sel, root = document) => root.querySelector(sel);

function levelBarHtml() {
    const g = Game.get(), lv = Game.level();
    const lo = levelStart(lv), hi = levelStart(lv + 1);
    const pct = Math.round(((g.xp - lo) / (hi - lo)) * 100);
    return `<div class="lvl-row"><span class="lvl-badge" aria-hidden="true">${lv}</span>
        <div class="lvl-main"><div class="lvl-title">Level ${lv} &middot; ${levelTitle(lv)}</div>
        <div class="bar" role="progressbar" aria-label="Progress to level ${lv + 1}" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
        <div class="muted small">${fmt(g.xp)} points &middot; ${fmt(hi - g.xp)} to level ${lv + 1}</div></div></div>`;
}

function heroHtml() {
    const g = Game.get(), n = Game.streakNow(), today = Game.today();
    const goalPct = Math.min(100, Math.round((today / g.goal) * 100));
    const streakNote = !n ? "Study today to start a streak." : Game.studiedToday() ? "You've studied today." : "Study today to keep it going.";
    return `<section class="panel hero">
        ${levelBarHtml()}
        <div class="hero-grid">
            <div class="hero-stat"><span class="flame${n && Game.studiedToday() ? " lit" : ""}" aria-hidden="true">&#128293;</span>
                <b>${fmt(n)}</b><span class="muted small">day streak</span><span class="muted tiny">${streakNote}</span></div>
            <div class="hero-stat"><div class="ring" style="--p:${goalPct}" role="img" aria-label="Daily goal: ${today} of ${g.goal} cards"><b>${Math.min(today, g.goal)}</b></div>
                <span class="muted small">of ${g.goal} today</span><span class="muted tiny">${today >= g.goal ? "Goal reached!" : "Daily goal"}</span></div>
        </div></section>`;
}

let toastTimer = null;
function toast(html) {
    let t = $("#toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; t.setAttribute("role", "status"); document.body.append(t); }
    t.innerHTML = html;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}
function celebrate(events) {
    for (const e of events) {
        if (e.type === "level") { toast(`<b>Level ${e.level}!</b> ${levelTitle(e.level)}`); track("level_up", { level: e.level }); }
        else if (e.type === "goal") toast(`<b>Daily goal reached!</b> Well done.`);
        else if (e.type === "streak" && e.days > 1) toast(`<b>${e.days}-day streak</b> &#128293;`);
        else if (e.type === "rest") toast(`A rest day was used to save your streak.`);
        else if (e.type === "freeze") toast(`You earned a rest day for your streak.`);
    }
}

const TESTAMENT = { heb: "Old Testament", grk: "New Testament", lat: "Vulgate" };
const MAX_DUE_PER_SESSION = 100;

let session = null;     // the study session in progress
let draft = null;       // the deck being edited
let draftIsNew = false;
let calcToken = 0;
const deckCache = new Map(); // deck id -> { sig, cards }: the words a deck matches

/* ------------------------------------------------------------------ routing */

const SCREENS = {
    "/": { title: "Bible Vocab: Hebrew, Greek and Latin flashcards", render: renderHome },
    "/deck": { title: "Edit deck", render: renderEditor },
    "/study": { title: "Studying", render: renderStudy },
    "/summary": { title: "Session finished", render: renderSummary },
    "/progress": { title: "Progress, backup and about", render: renderProgress },
};
let lastRoute = null;

function route() {
    const full = location.hash.slice(1) || "/";
    const path = full.startsWith("/deck/") ? "/deck" : full;
    const screen = SCREENS[path] || SCREENS["/"];
    if ((path === "/study" && !session) || (path === "/summary" && !(session && session.finished))) {
        location.hash = "#/";
        return;
    }
    teardownStudy();
    app.classList.remove("study-screen");
    clearTimeout(calcTimer); calcToken++;   // stop counting for the screen we are leaving
    if (path !== "/deck") draft = null;
    document.title = screen.title;
    window.scrollTo(0, 0);
    screen.render();
    if (lastRoute !== null && typeof gtag === "function") {
        gtag("event", "page_view", { page_location: location.href, page_title: screen.title });
    }
    lastRoute = path;
}
window.addEventListener("hashchange", route);

/* ------------------------------------------------------------------ decks: home screen */

const LANG_NAME = { heb: "Hebrew", grk: "Greek", lat: "Latin" };
const sigOf = (d) => JSON.stringify([d.lang, d.scope, d.from, d.to, d.corpusMin, d.corpusMax, d.passMin, d.passMax, d.mode, d.names, d.sure, d.order]);

function freqText(d) {
    const t = TESTAMENT[d.lang];
    const parts = [];
    const range = (min, max) => (max != null ? (min > 1 ? `${fmt(min)}–${fmt(max)} times` : `up to ${fmt(max)} times`) : `${fmt(min)}+ times`);
    if (d.corpusMin > 1 || d.corpusMax != null) parts.push(`used ${range(d.corpusMin, d.corpusMax)} in the ${t}`);
    if (d.scope !== "all" && (d.passMin > 1 || d.passMax != null)) parts.push(`${range(d.passMin, d.passMax)} in ${passageLabel(d)}`);
    return parts.length ? parts.join(" and ") : "all words";
}
const deckDescription = (d) => `${LANG_NAME[d.lang]} &middot; ${esc(passageLabel(d))} &middot; ${esc(freqText(d))} &middot; ${d.mode === "lex" ? "dictionary form" : "form in the passage"}`;

/** The words a deck matches, with this device's progress: { cards, due, fresh, later, started } */
async function deckInfo(d, onProgress) {
    const sig = sigOf(d);
    let hit = deckCache.get(d.id);
    if (!hit || hit.sig !== sig) {
        hit = { sig, cards: await buildSelection(d, onProgress) };
        deckCache.set(d.id, hit);
    }
    const cards = hit.cards;
    const recs = await Store.getCards(cards.map((c) => c.id));
    const now = Date.now();
    const due = [], fresh = [];
    let later = 0, waiting = 0;
    for (const c of cards) {
        const r = recs.get(c.id);
        if (!r) fresh.push(c);
        else if (isDue(r, now)) due.push({ ...c, rec: r });
        else if (r.reps === 0) waiting++;
        else later++;
    }
    due.sort((a, b) => a.rec.due - b.rec.due);
    return { cards, due, fresh, later: later + waiting, started: cards.length - fresh.length };
}

const homeInfo = new Map(); // deck id -> info, for the screen that is showing

function sessionPlan(ids) {
    const due = new Map(), fresh = new Map();
    for (const id of ids) {
        const d = Decks.get(id), info = homeInfo.get(id);
        if (!d || !info) continue;
        const tag = (c) => ({ ...c, deckLabel: passageLabel(d), whole: d.scope === "all" });
        info.due.forEach((c) => { if (!due.has(c.id)) due.set(c.id, tag(c)); });
        info.fresh.slice(0, d.perSession).forEach((c) => { if (!fresh.has(c.id)) fresh.set(c.id, tag(c)); });
    }
    const dueList = [...due.values()].sort((a, b) => a.rec.due - b.rec.due).slice(0, MAX_DUE_PER_SESSION);
    const freshList = [...fresh.values()].filter((c) => !due.has(c.id));
    return { due: dueList, fresh: freshList };
}

function repairDecks() {
    for (const d of Decks.all()) {
        const info = Data.bookInfo(d.scope);
        if (d.scope !== "all" && (!info || info.lang !== d.lang)) { d.scope = "all"; d.from = 1; d.to = null; }
        else if (d.scope !== "all") {
            const n = info.chapters.length;
            d.from = Math.min(d.from, n); d.to = d.to == null ? null : Math.min(Math.max(d.from, d.to), n);
        }
    }
}

function renderHome() {
    homeInfo.clear();
    repairDecks();
    const decks = Decks.all();
    const chosen = new Set(Decks.selected());
    app.innerHTML = heroHtml() + `
    <h2>My decks</h2>
    ${decks.length ? `<div class="deck-grid">${decks.map((d) => `
    <section class="deck" data-id="${d.id}" title="${esc(LANG_NAME[d.lang])}: ${esc(passageLabel(d))}">
        <div class="deck-top">
            <label class="pick-wrap"><input type="checkbox" class="pick" ${chosen.has(d.id) ? "checked" : ""} aria-label="Include ${esc(d.name || passageLabel(d))} in the next session"></label>
            <button type="button" class="gear" data-edit="${d.id}" aria-label="Edit deck ${esc(d.name || passageLabel(d))}" title="Edit deck">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            </button>
        </div>
        <h3 class="deck-name">${esc(d.name || passageLabel(d))}</h3>
        <div class="deck-stats small" aria-live="polite"><span class="spinner"></span></div>
        <button type="button" class="btn primary deck-study" data-study="${d.id}" aria-label="Study ${esc(d.name || passageLabel(d))}" disabled>Study</button>
    </section>`).join("")}</div>` : `<p class="notice">You don't have any decks yet. Press &ldquo;New deck&rdquo; below to choose the words you want to learn.</p>`}
    <div class="summary-line" id="summary" aria-live="polite"></div>
    <button type="button" class="btn primary block" id="start" disabled>Study selected decks</button>
    <p></p>
    <button type="button" class="btn block" id="newdeck">+ New deck</button>
    <p class="status" id="status"></p>`;
    $("#newdeck").addEventListener("click", () => { location.hash = "#/deck/new"; });
    $("#start").addEventListener("click", () => startSession(Decks.selected().filter((id) => chosenNow().has(id))));
    app.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => { location.hash = "#/deck/" + b.dataset.edit; }));
    app.querySelectorAll("[data-study]").forEach((b) => b.addEventListener("click", () => startSession([b.dataset.study])));
    app.querySelectorAll(".pick").forEach((c) => c.addEventListener("change", () => {
        Decks.setSelected([...chosenNow()]);
        updateHomeTotal();
    }));
    loadHomeStats();
}

const chosenNow = () => new Set([...app.querySelectorAll(".deck")].filter((el) => el.querySelector(".pick").checked).map((el) => el.dataset.id));

async function loadHomeStats() {
    const token = ++calcToken;
    for (const el of app.querySelectorAll(".deck")) {
        const id = el.dataset.id, d = Decks.get(id);
        const stats = el.querySelector(".deck-stats");
        try {
            const info = await deckInfo(d, (i, n, name) => { if (token === calcToken && name) stats.innerHTML = `<span class="spinner"></span> Loading ${esc(name)}…`; });
            if (token !== calcToken) return;
            homeInfo.set(id, info);
            const newToday = Math.min(info.fresh.length, d.perSession);
            stats.innerHTML = info.cards.length
                ? `<span><b>${fmt(info.cards.length)}</b> words</span><span><b>${fmt(info.due.length)}</b> due</span><span><b>${fmt(info.fresh.length)}</b> new</span><span><b>${fmt(info.started)}</b> started</span>`
                : `<span class="nomatch">No words match. Tap the gear to loosen the limits.</span>`;
            el.querySelector("[data-study]").disabled = info.due.length + newToday === 0;
        } catch (e) {
            if (token !== calcToken) return;
            stats.innerHTML = `<span class="status err">${esc(e.message)}</span>`;
        }
        if (token !== calcToken) return;
        updateHomeTotal();
    }
}

function updateHomeTotal() {
    const sum = $("#summary"), start = $("#start");
    if (!sum || !start) return;
    const ids = [...chosenNow()];
    const plan = sessionPlan(ids);
    const n = plan.due.length + plan.fresh.length;
    sum.innerHTML = ids.length
        ? (n ? `${plural(ids.length, "deck")} selected: <strong>${plural(n, "card")}</strong> this session (${fmt(plan.due.length)} due, ${fmt(plan.fresh.length)} new).`
             : "Nothing is due in the selected decks right now. Come back later, or raise the new words per session in a deck.")
        : "Tick one or more decks to study them together.";
    start.disabled = n === 0;
}

/* ------------------------------------------------------------------ decks: editor */

function renderEditor() {
    const id = location.hash.slice(7);
    if (id === "new") {
        if (!draft || !draftIsNew) { draft = Decks.blank(); draftIsNew = true; draft.corpusMin = 25; }
    } else if (!draft || draft.id !== id || draftIsNew) {
        const d = Decks.get(id);
        if (!d) { location.hash = "#/"; return; }
        draft = { ...d }; draftIsNew = false;
    }
    normalizeDraft();
    app.innerHTML = editorHtml();
    wireEditor();
    refreshSummary();
}

function normalizeDraft() {
    const d = draft;
    const info = Data.bookInfo(d.scope);
    if (d.scope !== "all" && (!info || info.lang !== d.lang)) {
        d.scope = Data.booksFor(d.lang)[0].id; d.from = 1; d.to = null;
    }
    if (d.scope === "all") return;
    const n = Data.bookInfo(d.scope).chapters.length;
    d.from = Math.min(Math.max(1, d.from || 1), n);
    d.to = Math.min(Math.max(d.from, d.to || n), n);
}

function editorHtml() {
    const d = draft;
    const books = Data.booksFor(d.lang);
    const info = Data.bookInfo(d.scope);
    const all = d.scope === "all";
    const nChapters = info ? info.chapters.length : 0;
    const opts = (from, to, sel) => {
        let h = "";
        for (let i = from; i <= to; i++) h += `<option value="${i}"${i === sel ? " selected" : ""}>${i}</option>`;
        return h;
    };
    const t = TESTAMENT[d.lang];
    const numRow = (idMin, idMax, min, max) => `<div class="row">
        <div class="field"><label for="${idMin}">at least</label><input id="${idMin}" type="number" inputmode="numeric" min="1" value="${min}"></div>
        <div class="field"><label for="${idMax}">at most</label><input id="${idMax}" type="number" inputmode="numeric" min="1" value="${max ?? ""}" placeholder="no limit"></div></div>`;
    return `
    <h2>${draftIsNew ? "New deck" : "Edit deck"}</h2>
    <section class="panel">
        <div class="field"><label for="dname">Deck name</label><input id="dname" type="text" maxlength="60" value="${esc(d.name)}" placeholder="e.g. Genesis 1–11, common words"></div>
    </section>
    <section class="panel">
        <h3>Language</h3>
        <div class="seg" id="lang" role="group" aria-label="Language">
            <button type="button" data-lang="heb" aria-pressed="${d.lang === "heb"}">Hebrew<small>Old Testament</small></button>
            <button type="button" data-lang="grk" aria-pressed="${d.lang === "grk"}">Greek<small>New Testament</small></button>
            <button type="button" data-lang="lat" aria-pressed="${d.lang === "lat"}">Latin<small>Vulgate &middot; beta</small></button>
        </div>
        ${d.lang === "lat" ? `<p class="muted small lat-note">Latin lemmas and English meanings are machine-generated (automatic lemmatization matched to Whitaker's dictionary; the deck builder can skip words that could not be double-checked) and may contain errors.</p>` : ""}
    </section>
    <section class="panel">
        <h3>Passage</h3>
        <div class="field">
            <label for="book">Book</label>
            <select id="book">
                <option value="all"${all ? " selected" : ""}>Whole ${t}</option>
                ${books.map((b) => `<option value="${b.id}"${b.id === d.scope ? " selected" : ""}>${esc(b.name)}</option>`).join("")}
            </select>
        </div>
        <div class="row" id="chapters" ${all ? "hidden" : ""}>
            <div class="field"><label for="from">From chapter</label><select id="from">${opts(1, nChapters, d.from)}</select></div>
            <div class="field"><label for="to">To chapter</label><select id="to">${opts(d.from, nChapters, d.to)}</select></div>
        </div>
    </section>
    <section class="panel">
        <h3>Which words</h3>
        <p class="muted small">Set a limit on either or both. Leave a box empty for no limit. For example: at least 100 times in the ${t} and at least 10 times in ${all ? "your passage" : esc(passageLabel(d))}.</p>
        <div class="freq-block"><span class="label">Times used in the whole ${t}</span>${numRow("cmin", "cmax", d.corpusMin, d.corpusMax)}</div>
        ${all ? `<p class="muted small">Choose a single book above to also set a limit for the passage.</p>`
              : `<div class="freq-block"><span class="label">Times used in ${esc(passageLabel(d))}</span>${numRow("pmin", "pmax", d.passMin, d.passMax)}</div>`}
        <label class="choice"><input type="checkbox" id="names" ${d.names ? "checked" : ""}>
            <span>Include names of people and places</span></label>
        ${d.lang === "lat" ? `<label class="choice"><input type="checkbox" id="sure" ${d.sure ? "checked" : ""}>
            <span>Only checked words (recommended)<small>Latin meanings are machine-made. Unticking adds words nobody has checked yet, which may be wrong.</small></span></label>` : ""}
    </section>
    <section class="panel">
        <h3>Quiz me on</h3>
        <div role="radiogroup" aria-label="What to be tested on">
            <label class="choice"><input type="radio" name="mode" value="lex" ${d.mode === "lex" ? "checked" : ""}>
                <span>The dictionary form<small>One card for each word, as a dictionary lists it.</small></span></label>
            <label class="choice"><input type="radio" name="mode" value="form" ${d.mode === "form" ? "checked" : ""}>
                <span>The word as it appears in the passage<small>The exact form found in the verse, with its grammar on the back.</small></span></label>
        </div>
    </section>
    <section class="panel">
        <h3>Each session</h3>
        <div class="row">
            <div class="field"><label for="order">Order of new words</label>
                <select id="order"><option value="freq"${d.order === "freq" ? " selected" : ""}>Most common first</option>
                <option value="text"${d.order === "text" ? " selected" : ""}>In the order of the passage</option></select></div>
            <div class="field"><label for="per">New words per session</label>
                <select id="per">${[5, 10, 15, 20, 30, 50].map((n) => `<option value="${n}"${n === d.perSession ? " selected" : ""}>${n}</option>`).join("")}</select></div>
        </div>
    </section>
    <div class="summary-line" id="summary" aria-live="polite">Counting&hellip;</div>
    <button type="button" class="btn primary block" id="save">Save deck</button>
    <p></p>
    <button type="button" class="btn block" id="cancel">Cancel</button>
    ${draftIsNew ? "" : `<p><button type="button" class="linkish" id="delete">Delete this deck</button></p>`}
    <p class="status" id="status"></p>`;
}

function wireEditor() {
    const d = draft;
    $("#dname").addEventListener("input", (e) => { d.name = e.target.value; });
    $("#lang").addEventListener("click", (e) => {
        const b = e.target.closest("button[data-lang]");
        if (!b || b.dataset.lang === d.lang) return;
        d.lang = b.dataset.lang;
        d.scope = Data.booksFor(d.lang)[0].id; d.from = 1; d.to = null;
        normalizeDraft(); rerenderEditor();
    });
    $("#book").addEventListener("change", (e) => { d.scope = e.target.value; d.from = 1; d.to = null; normalizeDraft(); rerenderEditor(); });
    const chapterChange = () => {
        d.from = Number($("#from").value); d.to = Number($("#to").value);
        if (d.to < d.from) d.to = d.from;
        rerenderEditor();
    };
    if ($("#from")) { $("#from").addEventListener("change", chapterChange); $("#to").addEventListener("change", chapterChange); }
    const numberInput = (id, key, nullable) => { const el = $(id); if (!el) return; el.addEventListener("input", (e) => {
        const v = e.target.value.trim();
        d[key] = v === "" ? (nullable ? null : 1) : Math.max(1, Math.floor(Number(v)) || 1);
        refreshSummary();
    }); };
    numberInput("#cmin", "corpusMin", false); numberInput("#cmax", "corpusMax", true);
    numberInput("#pmin", "passMin", false); numberInput("#pmax", "passMax", true);
    app.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener("change", () => { d.mode = r.value; refreshSummary(); }));
    $("#names").addEventListener("change", (e) => { d.names = e.target.checked; refreshSummary(); });
    if ($("#sure")) $("#sure").addEventListener("change", (e) => { d.sure = e.target.checked; refreshSummary(); });
    $("#order").addEventListener("change", (e) => { d.order = e.target.value; });
    $("#per").addEventListener("change", (e) => { d.perSession = Number(e.target.value); });
    $("#save").addEventListener("click", saveDraft);
    $("#cancel").addEventListener("click", () => { draft = null; location.hash = "#/"; });
    if ($("#delete")) $("#delete").addEventListener("click", () => {
        if (!confirm(`Delete the deck "${d.name || passageLabel(d)}"? Your progress on its words is kept.`)) return;
        Decks.remove(d.id); deckCache.delete(d.id); draft = null; track("deck_deleted"); location.hash = "#/";
    });
}

function rerenderEditor() { app.innerHTML = editorHtml(); wireEditor(); refreshSummary(); }

function saveDraft() {
    const d = draft;
    if ((d.corpusMax != null && d.corpusMax < d.corpusMin) || (d.passMax != null && d.passMax < d.passMin)) {
        $("#status").className = "status err";
        $("#status").textContent = "A limit is the wrong way round: \"at most\" is lower than \"at least\".";
        return;
    }
    if (!d.name.trim()) d.name = `${LANG_NAME[d.lang]}: ${passageLabel(d)}`;
    const wasNew = draftIsNew;
    Decks.put(d);
    if (wasNew) Decks.setSelected([...Decks.selected(), d.id]);
    track(wasNew ? "deck_created" : "deck_saved", { lang: d.lang, mode: d.mode, whole_testament: d.scope === "all", passage_limit: d.passMin > 1 || d.passMax != null, corpus_limit: d.corpusMin > 1 || d.corpusMax != null });
    draft = null;
    location.hash = "#/";
}

let calcTimer = null;
function refreshSummary() {
    clearTimeout(calcTimer);
    calcTimer = setTimeout(calcSummary, 200);
}

async function calcSummary() {
    const token = ++calcToken;
    const summary = $("#summary"), status = $("#status");
    if (!summary || !draft) return;
    const d = draft;
    if ((d.corpusMax != null && d.corpusMax < d.corpusMin) || (d.passMax != null && d.passMax < d.passMin)) {
        summary.textContent = "A limit is the wrong way round: \"at most\" is lower than \"at least\".";
        return;
    }
    status.className = "status";
    try {
        const cards = await buildSelection(d, (i, n, name) => {
            if (token === calcToken && name) status.innerHTML = `<span class="spinner"></span> Loading ${esc(name)}…`;
        });
        if (token !== calcToken) return;
        const recs = await Store.getCards(cards.map((c) => c.id));
        if (token !== calcToken) return;
        status.textContent = "";
        const started = cards.filter((c) => recs.has(c.id)).length;
        summary.innerHTML = cards.length
            ? `<strong>${fmt(cards.length)}</strong> ${cards.length === 1 ? "word matches" : "words match"} in ${esc(passageLabel(d))}. You have started ${fmt(started)} of them.`
            : "No words match. Try loosening the limits.";
    } catch (e) {
        if (token !== calcToken) return;
        summary.textContent = "";
        status.className = "status err";
        status.textContent = e.message;
    }
}

/* ------------------------------------------------------------------ study session */

function startSession(ids) {
    const decks = ids.map((id) => Decks.get(id)).filter(Boolean);
    const plan = sessionPlan(ids);
    const queue = [...plan.due, ...plan.fresh].map((c) => ({ ...c, retry: false }));
    if (!queue.length) return;
    session = {
        label: decks.length === 1 ? (decks[0].name || passageLabel(decks[0])) : plural(decks.length, "deck"),
        queue, total: queue.length, resolved: 0,
        known: 0, missed: [], history: [], finished: false, start: Date.now(), xp: 0, events: [], earned: [],
    };
    track("session_start", { decks: decks.length, cards: queue.length, lang: [...new Set(decks.map((d) => d.lang))].join("+") });
    location.hash = "#/study";
}

let flipped = false;
let busy = false;
let verseCache = new WeakMap();
let keyHandler = null;

/** Sizes the study screen to the visible window so Undo and Finish never fall below the fold. */
function fitStudy() {
    const h = document.querySelector("header");
    document.documentElement.style.setProperty("--hdr", (h ? h.offsetHeight : 56) + "px");
}
window.addEventListener("resize", fitStudy);

function teardownStudy() {
    if (keyHandler) { document.removeEventListener("keydown", keyHandler); keyHandler = null; }
}

function renderStudy() {
    app.classList.add("study-screen");
    fitStudy();
    app.innerHTML = `
    <div class="study-top">
        <div class="bar" role="progressbar" aria-label="Session progress" id="bar"><i style="width:0%"></i></div>
        <span class="count" id="count"></span>
    </div>
    <div class="card-wrap"><div class="card" id="card" role="button" tabindex="0"></div></div>
    <p class="tap-hint" id="hint"></p>
    <div class="grade-row">
        <button type="button" class="btn miss" id="miss">&#10007; Didn't know</button>
        <button type="button" class="btn know" id="know">&#10003; Knew it</button>
    </div>
    <div class="study-actions">
        <button type="button" class="linkish" id="undo">Undo last</button>
        <button type="button" class="linkish" id="finish">Finish session</button>
    </div>`;
    $("#miss").addEventListener("click", () => gradeCard(false, false));
    $("#know").addEventListener("click", () => gradeCard(true, false));
    $("#undo").addEventListener("click", undoLast);
    $("#finish").addEventListener("click", () => finishSession());
    attachSwipe($("#card"));
    keyHandler = (e) => {
        if (e.target.closest && e.target.closest("button, a, select, input") && e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        if (e.key === " " || e.key === "Enter") { e.preventDefault(); flip(); }
        else if (e.key === "ArrowRight") gradeCard(true, false);
        else if (e.key === "ArrowLeft") gradeCard(false, false);
    };
    document.addEventListener("keydown", keyHandler);
    showCard();
}

const strongs = (k) => k.replace(/^([HG])0*(\d+).*/, "$1$2");

function dirLang(lang) { return lang === "heb" ? 'dir="rtl" lang="he"' : lang === "lat" ? 'dir="ltr" lang="la"' : 'lang="grc"'; }

function tagsHtml(c) {
    const t = [];
    if (c.lex.a) t.push("Aramaic");
    if (c.lex.pn) t.push("name");
    return t.length ? `<div class="tags">${t.map((x) => `<span class="tag">${x}</span>`).join("")}</div>` : "";
}

function frontHtml(c) {
    const word = c.form !== undefined ? c.form : c.lex.l;
    const ref = c.form !== undefined ? `<p class="ref-line">${esc(refText(c.occ.book, c.occ.ch, c.occ.v))}</p>` : "";
    return `${tagsHtml(c)}<p class="word" ${dirLang(c.lang)}>${esc(word)}</p>${ref}`;
}

function freqFacts(c) {
    const test = TESTAMENT[c.lang];
    const out = [`<li><b>Used:</b> ${plural(c.corpusFreq, "time")} in the ${test}</li>`];
    if (!c.whole) {
        out.push(`<li>${plural(c.passFreq, "time")} in ${esc(c.deckLabel)}</li>`);
    }
    if (c.form !== undefined && c.formFreq > 1) out.push(`<li>This exact form: ${plural(c.formFreq, "time")} in ${c.whole ? "the " + test : "the passage"}</li>`);
    return out.join("");
}

function backHtml(c) {
    const pos = posLabel(c.lang, c.lex);
    const key = c.lang === "lat" ? "" : esc(strongs(c.lex.k));
    let head, extra = "";
    if (c.form !== undefined) {
        head = `<p class="word mid" ${dirLang(c.lang)}>${esc(c.form)}</p>
                <p class="gloss">${esc(c.lex.g)}</p>
                <p class="ref-line">from ${`<span ${dirLang(c.lang)}>${esc(c.lex.l)}</span>`}</p>`;
        const parse = decode(c.lang, c.gram);
        extra = `${c.eng ? `<li><b>In this verse:</b> &ldquo;${esc(c.eng)}&rdquo;</li>` : ""}${parse && parse !== pos ? `<li><b>Form:</b> ${esc(parse)}</li>` : ""}`;
    } else {
        head = `<p class="word mid" ${dirLang(c.lang)}>${esc(c.lex.l)}</p>
                <p class="gloss">${esc(c.lex.g)}</p>`;
    }
    return `${tagsHtml(c)}${head}
        <ul class="facts">${extra}${pos ? `<li><b>Part of speech:</b> ${esc(pos)}</li>` : ""}${freqFacts(c)}
        ${key ? `<li class="muted small">Strong's ${key}</li>` : `<li class="muted small">Machine-generated: this meaning may be wrong.${c.lang === "lat" ? ` <a href="${esc(reportUrl(c))}" target="_blank" rel="noopener">Report a wrong card</a>` : ""}</li>`}</ul>
        <div id="verse-slot"><p class="verse-ref">Loading verse&hellip;</p></div>`;
}

async function fillVerse(c, card) {
    const slot = $("#verse-slot");
    try {
        const parts = await exampleVerse(c);
        if (!slot || session.queue[0] !== card) return;
        const html = parts.map((p) => (p.hl ? `<mark>${esc(p.t)}</mark>` : esc(p.t))).join(" ");
        slot.innerHTML = `<div class="verse" ${dirLang(c.lang)}>${html}</div><p class="verse-ref">${esc(refText(c.occ.book, c.occ.ch, c.occ.v))}</p>`;
    } catch (e) {
        if (slot) slot.innerHTML = `<p class="verse-ref">${esc(e.message)}</p>`;
    }
}

function updateProgress() {
    const pct = session.total ? Math.round((session.resolved / session.total) * 100) : 0;
    $("#bar > i").style.width = pct + "%";
    $("#bar").setAttribute("aria-valuenow", pct);
    $("#count").textContent = `${session.resolved} / ${session.total} \u00b7 ${session.xp} pts`;
}

function showCard() {
    const el = $("#card");
    if (!session.queue.length) { finishSession(); return; }
    const c = session.queue[0];
    cancelFlip();
    flipped = false;
    el.className = "card enter";
    el.style.transform = "";
    enterTimer = setTimeout(() => el.classList.remove("enter"), 220);
    el.innerHTML = frontHtml(c);
    $("#hint").textContent = HINT;
    $("#undo").disabled = !session.history.length;
    updateProgress();
    busy = false;
}

const HINT = "Tap the card to flip it. Swipe right if you knew it, left if you didn't.";
const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)");
let flipping = false;
let flipTimers = [];
let enterTimer = null;
let pendingSwap = null;
const FLIP_MS = 150;

function cancelFlip() {
    flipTimers.forEach(clearTimeout); flipTimers = [];
    clearTimeout(enterTimer);
    pendingSwap = null;
    flipping = false;
}

/** If a flip is still turning, finish it at once (used before grading or dragging). */
function settleFlip() {
    if (!flipping) return;
    const swap = pendingSwap;
    flipTimers.forEach(clearTimeout); flipTimers = [];
    pendingSwap = null;
    flipping = false;
    if (swap) swap();
    const el = $("#card");
    if (el) el.classList.remove("flip-out", "flip-in");
}

/** Turns the card over: it spins edge-on, the other side is swapped in, then it spins back. */
function flip() {
    if (busy || flipping || !session || !session.queue.length) return;
    const el = $("#card");
    const c = session.queue[0];
    const toBack = !flipped;
    const swap = () => {
        if (!session || session.queue[0] !== c) return;
        flipped = toBack;
        el.innerHTML = toBack ? backHtml(c) : frontHtml(c);
        if (toBack) fillVerse(c, c);
    };
    if (REDUCED.matches) { swap(); return; }
    flipping = true;
    pendingSwap = swap;
    clearTimeout(enterTimer);
    el.classList.remove("enter", "flip-in");
    el.classList.add("flip-out");
    flipTimers.push(setTimeout(() => {
        pendingSwap = null;
        swap();
        el.classList.remove("flip-out");
        el.classList.add("flip-in");
        flipTimers.push(setTimeout(() => { el.classList.remove("flip-in"); flipping = false; }, FLIP_MS));
    }, FLIP_MS));
}

function attachSwipe(el) {
    let sx = 0, sy = 0, dx = 0, id = null, dragging = false;
    el.addEventListener("pointerdown", (e) => {
        if (busy) return;
        settleFlip();
        el.classList.remove("enter");
        sx = e.clientX; sy = e.clientY; dx = 0; id = e.pointerId; dragging = false;
    });
    el.addEventListener("pointermove", (e) => {
        if (id !== e.pointerId) return;
        dx = e.clientX - sx;
        const dy = e.clientY - sy;
        if (!dragging && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
            dragging = true;
            try { el.setPointerCapture(id); } catch { /* ignore */ }
            el.classList.add("dragging");
        }
        if (dragging) {
            el.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
            el.classList.toggle("tint-right", dx > 40);
            el.classList.toggle("tint-left", dx < -40);
        }
    });
    const end = (e) => {
        if (id !== e.pointerId) return;
        id = null;
        el.classList.remove("dragging", "tint-right", "tint-left");
        if (dragging) {
            dragging = false;
            if (e.type === "pointerup" && Math.abs(dx) > 90) { gradeCard(dx > 0, true).then((ok) => { if (!ok) el.style.transform = ""; }); return; }
            el.style.transform = "";
        } else if (e.type === "pointerup" && Math.abs(e.clientX - sx) < 10 && Math.abs(e.clientY - sy) < 10 && !(e.target.closest && e.target.closest("a"))) {
            flip();
        }
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
}

async function gradeCard(known, bySwipe) {
    if (busy || !session || !session.queue.length) return false;
    settleFlip();
    busy = true;
    const el = $("#card");
    el.classList.remove("enter");
    clearTimeout(enterTimer);
    const c = session.queue[0];
    const prev = (await Store.getCards([c.id])).get(c.id) || null;
    session.history.push({
        queue: session.queue.slice(), prev, id: c.id, known, retry: c.retry,
        resolved: session.resolved, knownCount: session.known, missedCount: session.missed.length,
    });
    if (!c.retry) {
        await Store.putCard(grade(prev || newCard(c.id), known));
        const r = Game.grade(known);
        session.history[session.history.length - 1].game = r.delta;
        session.xp += r.delta.xp;
        session.events.push(...r.events);
        celebrate(r.events);
    }
    session.queue.shift();
    if (known) {
        session.resolved++;
        if (!c.retry) session.known++;
    } else {
        if (!c.retry) session.missed.push(c);
        c.retry = true;
        session.queue.splice(Math.min(session.queue.length, 3), 0, c);
    }
    track("card_graded", { result: known ? "known" : "missed", mode: c.form !== undefined ? "form" : "lex", lang: c.lang, input: bySwipe ? "swipe" : "button" });
    el.style.transform = "";
    el.classList.add(known ? "fly-right" : "fly-left");
    setTimeout(() => (session && location.hash === "#/study" ? showCard() : null), 190);
    return true;
}

async function undoLast() {
    if (busy || !session || !session.history.length) return;
    busy = true;
    const h = session.history.pop();
    if (!h.retry) {
        if (h.prev) await Store.putCard(h.prev); else await Store.deleteCard(h.id);
        if (h.game) { Game.undo(h.game); session.xp -= h.game.xp; }
    }
    session.queue = h.queue;
    const again = h.queue.find((x) => x.id === h.id);
    if (again) again.retry = h.retry;
    session.resolved = h.resolved;
    session.known = h.knownCount;
    session.missed.length = h.missedCount;
    showCard();
}

async function finishSession() {
    if (!session || session.finished) return;
    session.finished = true;
    busy = true;
    const graded = session.known + session.missed.length;
    const ev = Game.finish(graded, session.missed.length);
    session.events.push(...ev);
    for (const e of ev) if (e.type === "bonus") session.xp += e.xp;
    const cards = await Store.allCards();
    const stats = { started: cards.length, mature: cards.filter((r) => stage(r) === "mature").length };
    session.earned = [...ev.filter((e) => e.type === "badge").map((e) => e.badge), ...Game.checkBadges(stats)];
    session.earned.forEach((b) => track("badge_earned", { badge: b.id }));
    track("session_complete", { known: session.known, missed: session.missed.length, total: session.total, resolved: session.resolved });
    location.hash = "#/summary";
}

/* ------------------------------------------------------------------ summary */

function renderSummary() {
    const s = session;
    const attempted = s.known + s.missed.length;
    const mins = Math.max(1, Math.round((Date.now() - s.start) / 60000));
    app.innerHTML = `
    <h2>Session finished</h2>
    <div class="panel">
        <div class="stat-grid">
            <div class="stat"><b>${fmt(s.known)}</b>knew it first time</div>
            <div class="stat"><b>${fmt(s.missed.length)}</b>to practise more</div>
        </div>
        ${attempted ? summaryRewardsHtml(s) : ""}
        <p class="muted">${attempted ? `You went through ${plural(attempted, "card")} from ${esc(s.label)} in about ${plural(mins, "minute")}.` : "No cards were graded this time."}
        Cards you knew will come back after longer and longer gaps. Cards you missed come back soon.</p>
        ${s.missed.length ? `<h3>Words to practise</h3><ul class="missed-list">${s.missed.map((c) => `
            <li><span class="w" ${dirLang(c.lang)}>${esc(c.form !== undefined ? c.form : c.lex.l)}</span><span>${esc(c.lex.g)}</span></li>`).join("")}</ul>` : ""}
    </div>
    <button type="button" class="btn primary block" id="again">Study more</button>
    <p></p>
    <button type="button" class="btn block" id="done">Dashboard</button>`;
    $("#again").addEventListener("click", () => { session = null; location.hash = "#/"; });
    $("#done").addEventListener("click", () => { session = null; location.hash = "#/"; });
}

function summaryRewardsHtml(s) {
    const lv = s.events.filter((e) => e.type === "level").pop();
    const n = Game.streakNow(), g = Game.get(), today = Game.today();
    return `<div class="reward">
        <div class="reward-xp">+${fmt(s.xp)} points</div>
        ${s.events.some((e) => e.type === "bonus") ? `<div class="muted small">includes a ${fmt(s.events.find((e) => e.type === "bonus").xp)}-point bonus for finishing</div>` : ""}
        ${lv ? `<div class="reward-line">&#11088; Level ${lv.level}: ${levelTitle(lv.level)}</div>` : ""}
        <div class="reward-line">&#128293; ${n ? plural(n, "day") + " in a row" : "Streak starts with your next session"}</div>
        <div class="reward-line">&#127919; Today: ${Math.min(today, g.goal)} of ${g.goal} cards${today >= g.goal ? " &#10003;" : ""}</div>
        ${s.earned.map((b) => `<div class="reward-line badge-new">${b.icon} New badge: <b>${esc(b.name)}</b></div>`).join("")}
        ${levelBarHtml()}
    </div>`;
}

/* ------------------------------------------------------------------ progress, backup, about */

/* ------------------------------------------------------------------ sync panel (optional sign-in) */

function syncLine(s) {
    if (s.status === "syncing") return "Syncing\u2026";
    if (s.status === "offline") return "Offline. It will sync when you're back online.";
    if (s.status === "error") return s.lastError || "Sync didn't work this time. It will try again.";
    if (!s.lastRun) return "";
    const mins = Math.floor((Date.now() - s.lastRun) / 60000);
    return mins < 1 ? "Synced just now." : mins < 60 ? `Synced ${plural(mins, "minute")} ago.` : `Synced ${new Date(s.lastRun).toLocaleString()}.`;
}

function syncPanelHtml() {
    const s = Sync.syncStatus(), a = s.account;
    if (!a) {
        return `<h3>Sync between devices</h3>
        <p class="muted small">Optional. Sign in with Google to keep your progress, points, streak and decks in step on your phone and your computer. The app works the same without it. If you sign in, your study progress is stored in your account and is visible only to you.</p>
        <button type="button" class="btn primary" id="sync-in">Sign in with Google</button>
        <p class="status${s.lastError ? " err" : ""}" id="sync-status" role="status">${esc(s.lastError)}</p>`;
    }
    return `<h3>Sync between devices</h3>
        <p>Signed in as <strong>${esc(a.email || a.name || "your Google account")}</strong>.</p>
        <p class="status${s.status === "error" ? " err" : ""}" id="sync-status" role="status">${esc(syncLine(s))}</p>
        <div class="row">
            <button type="button" class="btn" id="sync-now">Sync now</button>
            <button type="button" class="btn" id="sync-out">Sign out</button>
        </div>
        <p class="muted small">Signing out keeps everything on this device.</p>
        <p><button type="button" class="linkish" id="sync-del">Delete my synced data</button></p>`;
}

function updateSyncPanel() {
    const el = $("#sync-panel");
    if (!el) return;
    el.innerHTML = syncPanelHtml();
    const busy = (b, on) => { if (b) b.disabled = on; };
    const act = async (btn, fn) => { busy(btn, true); try { await fn(); } finally { updateSyncPanel(); } };
    $("#sync-in")?.addEventListener("click", (e) => act(e.currentTarget, async () => {
        track("sync_signin");
        await Sync.signIn();
    }));
    $("#sync-now")?.addEventListener("click", (e) => act(e.currentTarget, () => { track("sync_now"); return Sync.syncNow(); }));
    $("#sync-out")?.addEventListener("click", (e) => act(e.currentTarget, async () => { track("sync_signout"); await Sync.signOut(); }));
    $("#sync-del")?.addEventListener("click", (e) => {
        if (!confirm("Delete your synced progress from the cloud and remove your sign-in record? Progress on this device stays. (You will be asked to sign in once more to confirm.)")) return;
        act(e.currentTarget, async () => { track("sync_delete"); await Sync.deleteCloud(); });
    });
}

/** After a sync brought something new in: redraw the screen, unless a study session or the deck editor is open. */
function refreshAfterSync() {
    const path = location.hash.slice(1) || "/";
    if (path === "/") renderHome();
    else if (path === "/progress") renderProgress();
}

async function renderProgress() {
    app.innerHTML = `<h2>Progress and backup</h2>${heroHtml()}${gameHtml()}<div class="panel" id="stats"><span class="spinner"></span> Loading&hellip;</div>
    <section class="panel" id="sync-panel"></section>
    <section class="panel">
        <h3>Back up your progress</h3>
        <p class="muted small">Your progress is saved on this device. Save a backup file to move it to another device or keep it safe.</p>
        <div class="row">
            <button type="button" class="btn" id="export">Save backup file</button>
            <button type="button" class="btn" id="import">Load backup file</button>
        </div>
        <input type="file" id="file" accept="application/json,.json" hidden>
        <p class="status" id="bk-status"></p>
        <p><button type="button" class="linkish" id="reset">Erase all my progress</button></p>
    </section>
    <section class="panel">
        <h3>Use without internet</h3>
        <p class="muted small">Books you study are saved on this device automatically. To save a whole language now, choose below (about 4 MB each for Hebrew and Latin, 1.5 MB for Greek, after compression).</p>
        <div class="row">
            <button type="button" class="btn" data-offline="heb">Save Hebrew OT</button>
            <button type="button" class="btn" data-offline="grk">Save Greek NT</button>
            <button type="button" class="btn" data-offline="lat">Save Latin Vulgate</button>
        </div>
        <p class="status" id="off-status"></p>
    </section>
    <section class="panel">
        <h3>About and privacy</h3>
        <p><strong>Privacy.</strong> Bible Vocab uses Google Analytics to count visits and see which features get used, so the app can be improved. You don't need an account, and nothing you type into the app is collected. Your data will never be sold or given away.</p>
        <p class="small muted">If you choose to sign in with Google to sync, your study progress (cards, points, streak and decks) is stored in your account so it can follow you between devices. Only you can see it, and you can delete it from this screen at any time.</p>
        <p class="small muted"><strong>Word data.</strong> Hebrew and Greek texts, word forms, grammar and the Greek glosses are from <a href="https://www.stepbible.org/" target="_blank" rel="noopener">STEP Bible</a> (STEPBible.org), created by Tyndale House, Cambridge, and licensed <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; see <a href="https://STEPBible.github.io/STEPBible-Data" target="_blank" rel="noopener">STEPBible-Data</a>. The Hebrew text is the Leningrad Codex, prepared by the <a href="https://github.com/openscriptures/morphhb" target="_blank" rel="noopener">OpenScriptures Hebrew Bible</a> project. Hebrew meanings come from the <a href="https://github.com/openscriptures/HebrewLexicon" target="_blank" rel="noopener">OpenScriptures Hebrew Lexicon</a> (built on Brown-Driver-Briggs and Strong's), with some hand-written glosses and English renderings from the STEPBible text. Prefixes and suffixes were joined to their words, and the NA28 text is used for Greek.</p>
        <p class="small muted"><strong>Latin.</strong> The Latin text is the <a href="https://ebible.org/find/details.php?id=latVUC" target="_blank" rel="noopener">Clementine Vulgate</a> (1598; public domain) from eBible.org, numbered as in the Vulgate (so the Psalms follow the Vulgate numbering). Words were split and labelled by a <a href="https://stanfordnlp.github.io/stanza/" target="_blank" rel="noopener">Stanza</a> Latin model (trained on the Index Thomisticus Treebank, CC BY-NC-SA 3.0), their dictionary forms were taken from the automatic LASLA-model lemmatization of the Vulgate in <a href="https://github.com/lascivaroma/latin-lemmatized-texts" target="_blank" rel="noopener">latin-lemmatized-texts</a> (annotation CC BY-SA 4.0), and their dictionary entries and English meanings come from <a href="https://github.com/mk270/whitakers-words" target="_blank" rel="noopener">William Whitaker's Words</a> (freely usable by his permission). These steps are done by machine and then reviewed by an AI reviewer, so the Latin section is a <strong>beta</strong>: lemmas, meanings and grammar labels may still contain errors. The Stanza model was trained on a CC BY-NC-SA 3.0 treebank, and the lemmatizer behind the GreLa lemmas on LASLA and PROIEL data reported as CC BY-NC-SA; the GreLa repositories give conflicting licence labels (CC BY / CC BY-SA 4.0).</p>
        <p class="small muted">Free, with no ads. If it helps you, the heart at the top is the way to support it.</p>
    </section>`;
    renderStats();
    updateSyncPanel();
    if (!Sync.account()) Sync.preload();
    app.querySelectorAll("[data-goal]").forEach((b) => b.addEventListener("click", () => {
        Game.setGoal(+b.dataset.goal); track("goal_set", { goal: +b.dataset.goal }); renderProgress();
    }));
    $("#export").addEventListener("click", exportBackup);
    $("#import").addEventListener("click", () => $("#file").click());
    $("#file").addEventListener("change", importBackup);
    $("#reset").addEventListener("click", resetProgress);
    app.querySelectorAll("[data-offline]").forEach((b) => b.addEventListener("click", () => saveOffline(b.dataset.offline, b)));
}

function gameHtml() {
    const g = Game.get();
    const week = Game.week().map((d) => `<div class="day${d.n >= g.goal ? " full" : d.n ? " some" : ""}${d.today ? " today" : ""}"
        title="${d.n} cards"><span>${d.label}</span><i></i><small>${d.n}</small></div>`).join("");
    const badges = BADGES.map((b) => {
        const got = !!g.badges[b.id];
        return `<li class="badge${got ? " got" : ""}"><span class="bi" aria-hidden="true">${b.icon}</span><b>${esc(b.name)}</b><span class="small muted">${got ? "Earned" : esc(b.desc)}</span></li>`;
    }).join("");
    return `<section class="panel">
        <h3>This week</h3>
        <div class="week" aria-label="Cards studied in the last 7 days">${week}</div>
        <p class="muted small">Best streak: ${plural(Math.max(g.best, Game.streakNow()), "day")}. Rest days saved: ${g.freezes} (one is earned every 7-day streak; a rest day protects a day you miss).</p>
        <h3>Daily goal</h3>
        <div class="seg" role="group" aria-label="Daily goal in cards">${GOAL_CHOICES.map((n) => `<button type="button" data-goal="${n}" aria-pressed="${n === g.goal}">${n}</button>`).join("")}</div>
        <p class="muted small">Cards a day. Pick something you can do even on a busy day. You earn ${XP_KNOWN} points for a card you knew, a few for trying, and a bonus for finishing a session.</p>
        <h3>Badges</h3>
        <ul class="badges">${badges}</ul></section>`;
}

async function renderStats() {
    const cards = await Store.allCards();
    const el = $("#stats");
    if (!el) return;
    const now = Date.now();
    const c = { learning: 0, young: 0, mature: 0, due: 0 };
    const by = { heb: 0, grk: 0, lat: 0 };
    for (const r of cards) {
        const st = stage(r);
        if (st !== "new") c[st]++;
        if (isDue(r, now)) c.due++;
        const l = r.id.split(":")[0];
        if (l in by) by[l]++;
    }
    el.innerHTML = cards.length ? `
        <div class="stat-grid">
            <div class="stat"><b>${fmt(cards.length)}</b>cards started</div>
            <div class="stat"><b>${fmt(c.due)}</b>due for review now</div>
            <div class="stat"><b>${fmt(c.learning)}</b>still learning</div>
            <div class="stat"><b>${fmt(c.young + c.mature)}</b>remembered (${fmt(c.mature)} for 3+ weeks)</div>
        </div>
        <p class="muted small">Hebrew cards: ${fmt(by.heb)}. Greek cards: ${fmt(by.grk)}. Latin cards: ${fmt(by.lat)}.${Store.persistent ? "" : " This browser could not use its main storage; progress is kept in a smaller fallback."}</p>`
        : `<p class="muted">No progress yet. Pick a passage on the first screen and start a session.</p>`;
}

async function exportBackup() {
    const data = await Store.exportAll();
    data.game = Game.exportData();
    data.decks = Decks.all();
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `bible-vocab-progress-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    $("#bk-status").className = "status";
    $("#bk-status").textContent = `Saved ${plural(data.cards.length, "card")}.`;
    track("backup_export");
}

async function importBackup(e) {
    const file = e.target.files[0];
    const st = $("#bk-status");
    if (!file) return;
    try {
        const parsed = JSON.parse(await file.text());
        const n = await Store.importAll(parsed);
        Game.importData(parsed.game);
        Decks.importAll(parsed.decks);
        st.className = "status";
        st.textContent = n ? `Loaded ${plural(n, "card")} from the backup.` : "That backup has nothing newer than what is already here.";
        track("backup_import");
        renderStats();
    } catch (err) {
        st.className = "status err";
        st.textContent = err.message || "That file couldn't be read.";
    }
    e.target.value = "";
}

async function resetProgress() {
    const synced = Sync.account() ? " It will also be erased from your synced account and from your other devices." : "";
    if (!confirm(`Erase all your Bible Vocab progress on this device?${synced} This can't be undone. (Tip: save a backup file first.)`)) return;
    await Store.clearAll();
    Game.reset();
    Sync.erased();
    await renderProgress();
    $("#bk-status").className = "status";
    $("#bk-status").textContent = "Progress erased.";
}

async function saveOffline(lang, btn) {
    const st = $("#off-status");
    btn.disabled = true;
    st.className = "status";
    try {
        await Data.saveForOffline(lang, (i, n, name) => {
            st.innerHTML = i < n ? `<span class="spinner"></span> Saving ${esc(name)} (${i + 1} of ${n})…` : "";
        });
        st.textContent = `${{ heb: "Hebrew Old Testament", grk: "Greek New Testament", lat: "Latin Vulgate" }[lang]} saved on this device.`;
        track("offline_save", { lang });
    } catch (e) {
        st.className = "status err";
        st.textContent = e.message;
    }
    btn.disabled = false;
}

/* ------------------------------------------------------------------ install, theme, service worker */

function initInstall() {
    const btn = $("#install");
    let deferred = null;
    window.addEventListener("beforeinstallprompt", (e) => {
        e.preventDefault();
        deferred = e;
        btn.hidden = false;
    });
    btn.addEventListener("click", async () => {
        if (!deferred) return;
        deferred.prompt();
        await deferred.userChoice.catch(() => {});
        deferred = null;
        btn.hidden = true;
    });
    window.addEventListener("appinstalled", () => {
        btn.hidden = true;
        track("app_installed");
    });
}

function initTheme() {
    const btn = $("#theme-toggle");
    const apply = (t) => {
        if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
        else delete document.documentElement.dataset.theme;
        const label = `Theme: ${t === "light" || t === "dark" ? t : "follows your device"}. Tap to change.`;
        btn.setAttribute("aria-label", label);
        btn.title = label;
    };
    let t = lsGet("theme", "auto");
    apply(t);
    btn.addEventListener("click", () => {
        t = t === "auto" ? "light" : t === "light" ? "dark" : "auto";
        lsSet("theme", t);
        apply(t);
    });
}

function initServiceWorker() {
    if (!("serviceWorker" in navigator) || new URLSearchParams(location.search).has("nosw")) return;
    navigator.serviceWorker.register("./sw.js").catch(() => {});
    // Whatever loaded before the worker took over is requested again, so it is saved for offline use.
    navigator.serviceWorker.ready.then(() => {
        if (navigator.serviceWorker.controller) Data.recache();
        else navigator.serviceWorker.addEventListener("controllerchange", () => Data.recache(), { once: true });
    }).catch(() => {});
}

/* ------------------------------------------------------------------ start */

async function main() {
    initTheme();
    initInstall();
    initSupport();
    app.innerHTML = `<p class="notice"><span class="spinner"></span> Loading&hellip;</p>`;
    try {
        await Store.init();
        await Data.init();
    } catch (e) {
        app.innerHTML = `<p class="notice status err">${esc(e.message)}</p>`;
        return;
    }
    initServiceWorker();
    route();
    Sync.onSync((s) => {
        if ($("#sync-panel")) updateSyncPanel();
        if (s.changed) refreshAfterSync();
    });
    Sync.init();
}
main();
