import { Data, buildSelection, exampleVerse, passageLabel, refText } from "./data.js";
import { Store, lsGet, lsSet } from "./store.js";
import { grade, isDue, stage, newCard } from "./srs.js";
import { decode, posLabel } from "./morph.js";
import { initSupport, track } from "./support.js";
import { Game, BADGES, GOAL_CHOICES, levelTitle, levelStart, XP_KNOWN } from "./game.js";

const app = document.getElementById("app");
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

const TESTAMENT = { heb: "Old Testament", grk: "New Testament" };
const MAX_DUE_PER_SESSION = 100;

const DEFAULTS = {
    lang: "heb", scope: "Gen", from: 1, to: 11, minFreq: 25, maxFreq: null,
    basis: "corpus", mode: "lex", names: false, order: "freq", perSession: 10,
};
let cfg = { ...DEFAULTS, ...lsGet("settings", {}) };
const saveCfg = () => lsSet("settings", cfg);

let session = null;     // the study session in progress
let selection = null;   // result of the latest count on the setup screen
let calcToken = 0;

/* ------------------------------------------------------------------ routing */

const SCREENS = {
    "/": { title: "Bible Vocab: Hebrew and Greek flashcards", render: renderSetup },
    "/study": { title: "Studying", render: renderStudy },
    "/summary": { title: "Session finished", render: renderSummary },
    "/progress": { title: "Progress, backup and about", render: renderProgress },
};
let lastRoute = null;

function route() {
    const path = location.hash.slice(1) || "/";
    const screen = SCREENS[path] || SCREENS["/"];
    if ((path === "/study" && !session) || (path === "/summary" && !(session && session.finished))) {
        location.hash = "#/";
        return;
    }
    teardownStudy();
    document.title = screen.title;
    window.scrollTo(0, 0);
    screen.render();
    if (lastRoute !== null && typeof gtag === "function") {
        gtag("event", "page_view", { page_location: location.href, page_title: screen.title });
    }
    lastRoute = path;
}
window.addEventListener("hashchange", route);

/* ------------------------------------------------------------------ setup screen */

function setupHtml() {
    const books = Data.booksFor(cfg.lang);
    const info = Data.bookInfo(cfg.scope);
    const all = cfg.scope === "all";
    const nChapters = info ? info.chapters.length : 0;
    const opts = (from, to, sel) => {
        let h = "";
        for (let i = from; i <= to; i++) h += `<option value="${i}"${i === sel ? " selected" : ""}>${i}</option>`;
        return h;
    };
    const testament = TESTAMENT[cfg.lang];
    return `
    <section class="panel">
        <h3>Language</h3>
        <div class="seg" id="lang" role="group" aria-label="Language">
            <button type="button" data-lang="heb" aria-pressed="${cfg.lang === "heb"}">Hebrew<small>Old Testament</small></button>
            <button type="button" data-lang="grk" aria-pressed="${cfg.lang === "grk"}">Greek<small>New Testament</small></button>
        </div>
    </section>
    <section class="panel">
        <h3>Passage</h3>
        <div class="field">
            <label for="book">Book</label>
            <select id="book">
                <option value="all"${all ? " selected" : ""}>Whole ${testament}</option>
                ${books.map((b) => `<option value="${b.id}"${b.id === cfg.scope ? " selected" : ""}>${esc(b.name)}</option>`).join("")}
            </select>
        </div>
        <div class="row" id="chapters" ${all ? "hidden" : ""}>
            <div class="field"><label for="from">From chapter</label><select id="from">${opts(1, nChapters, cfg.from)}</select></div>
            <div class="field"><label for="to">To chapter</label><select id="to">${opts(cfg.from, nChapters, cfg.to)}</select></div>
        </div>
    </section>
    <section class="panel">
        <h3>Which words</h3>
        <div class="row">
            <div class="field"><label for="min">Used at least (times)</label><input id="min" type="number" inputmode="numeric" min="1" value="${cfg.minFreq}"></div>
            <div class="field"><label for="max">No more than (optional)</label><input id="max" type="number" inputmode="numeric" min="1" value="${cfg.maxFreq ?? ""}" placeholder="no limit"></div>
        </div>
        <div class="field" role="radiogroup" aria-label="Count how often a word is used">
            <span class="label">Count how often a word is used&hellip;</span>
            <label class="choice"><input type="radio" name="basis" value="corpus" ${cfg.basis === "corpus" ? "checked" : ""}>
                <span>in the whole ${testament}<small>A word used 40 times in the ${testament} counts as 40, wherever it appears.</small></span></label>
            <label class="choice"><input type="radio" name="basis" value="passage" ${cfg.basis === "passage" ? "checked" : ""} ${all ? "disabled" : ""}>
                <span>in the passage I chose<small>${all ? "Choose a book above to use this." : "Only the uses inside the chapters above are counted."}</small></span></label>
        </div>
        <label class="choice"><input type="checkbox" id="names" ${cfg.names ? "checked" : ""}>
            <span>Include names of people and places</span></label>
    </section>
    <section class="panel">
        <h3>Quiz me on</h3>
        <div role="radiogroup" aria-label="What to be tested on">
            <label class="choice"><input type="radio" name="mode" value="lex" ${cfg.mode === "lex" ? "checked" : ""}>
                <span>The dictionary form<small>One card for each word, as a dictionary lists it.</small></span></label>
            <label class="choice"><input type="radio" name="mode" value="form" ${cfg.mode === "form" ? "checked" : ""}>
                <span>The word as it appears in the passage<small>The exact form found in the verse, with its grammar on the back.</small></span></label>
        </div>
    </section>
    <section class="panel">
        <h3>Each session</h3>
        <div class="row">
            <div class="field"><label for="order">Order of new words</label>
                <select id="order"><option value="freq"${cfg.order === "freq" ? " selected" : ""}>Most common first</option>
                <option value="text"${cfg.order === "text" ? " selected" : ""}>In the order of the passage</option></select></div>
            <div class="field"><label for="per">New words per session</label>
                <select id="per">${[5, 10, 15, 20, 30, 50].map((n) => `<option value="${n}"${n === cfg.perSession ? " selected" : ""}>${n}</option>`).join("")}</select></div>
        </div>
    </section>
    <div class="summary-line" id="summary" aria-live="polite">Counting&hellip;</div>
    <button type="button" class="btn primary block" id="start" disabled>Start studying</button>
    <p class="status" id="status"></p>`;
}

function renderSetup() {
    app.innerHTML = heroHtml() + setupHtml();
    wireSetup();
    refreshSummary();
}

function normalizeScope() {
    const info = Data.bookInfo(cfg.scope);
    if (cfg.scope !== "all" && (!info || info.lang !== cfg.lang)) {
        cfg.scope = Data.booksFor(cfg.lang)[0].id;
        cfg.from = 1;
        cfg.to = null;
    }
    if (cfg.scope === "all") { cfg.basis = "corpus"; return; }
    const n = Data.bookInfo(cfg.scope).chapters.length;
    cfg.from = Math.min(Math.max(1, cfg.from || 1), n);
    cfg.to = Math.min(Math.max(cfg.from, cfg.to || n), n);
}

function wireSetup() {
    $("#lang").addEventListener("click", (e) => {
        const b = e.target.closest("button[data-lang]");
        if (!b || b.dataset.lang === cfg.lang) return;
        cfg.lang = b.dataset.lang;
        cfg.scope = Data.booksFor(cfg.lang)[0].id;
        cfg.from = 1; cfg.to = null;
        normalizeScope(); saveCfg(); renderSetup();
    });
    $("#book").addEventListener("change", (e) => {
        cfg.scope = e.target.value;
        cfg.from = 1; cfg.to = null;
        normalizeScope(); saveCfg(); renderSetup();
    });
    const chapterChange = () => {
        cfg.from = Number($("#from").value);
        cfg.to = Number($("#to").value);
        if (cfg.to < cfg.from) cfg.to = cfg.from;
        saveCfg(); renderSetup();
    };
    if ($("#from")) { $("#from").addEventListener("change", chapterChange); $("#to").addEventListener("change", chapterChange); }
    const numberInput = (id, key, nullable) => $(id).addEventListener("input", (e) => {
        const v = e.target.value.trim();
        cfg[key] = v === "" ? (nullable ? null : 1) : Math.max(1, Math.floor(Number(v)) || 1);
        saveCfg(); refreshSummary();
    });
    numberInput("#min", "minFreq", false);
    numberInput("#max", "maxFreq", true);
    app.querySelectorAll('input[name="basis"]').forEach((r) => r.addEventListener("change", () => { cfg.basis = r.value; saveCfg(); refreshSummary(); }));
    app.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener("change", () => { cfg.mode = r.value; saveCfg(); refreshSummary(); }));
    $("#names").addEventListener("change", (e) => { cfg.names = e.target.checked; saveCfg(); refreshSummary(); });
    $("#order").addEventListener("change", (e) => { cfg.order = e.target.value; saveCfg(); refreshSummary(); });
    $("#per").addEventListener("change", (e) => { cfg.perSession = Number(e.target.value); saveCfg(); refreshSummary(); });
    $("#start").addEventListener("click", startSession);
}

let calcTimer = null;
function refreshSummary() {
    clearTimeout(calcTimer);
    calcTimer = setTimeout(calcSummary, 200);
}

async function calcSummary() {
    const token = ++calcToken;
    const summary = $("#summary"), status = $("#status"), start = $("#start");
    if (!summary) return;
    selection = null;
    start.disabled = true;
    if (cfg.maxFreq != null && cfg.maxFreq < cfg.minFreq) {
        summary.textContent = "The most uses is lower than the fewest uses. Please adjust the numbers.";
        return;
    }
    status.className = "status";
    try {
        const cards = await buildSelection(cfg, (i, n, name) => {
            if (token === calcToken && name) status.innerHTML = `<span class="spinner"></span> Loading ${esc(name)}…`;
        });
        if (token !== calcToken) return;
        const recs = await Store.getCards(cards.map((c) => c.id));
        if (token !== calcToken) return;
        const now = Date.now();
        const due = [], fresh = [];
        let later = 0, waiting = 0;
        for (const c of cards) {
            const r = recs.get(c.id);
            if (!r) fresh.push(c);
            else if (isDue(r, now)) { c.rec = r; due.push(c); }
            else if (r.reps === 0) waiting++;
            else later++;
        }
        due.sort((a, b) => a.rec.due - b.rec.due);
        const newCards = fresh.slice(0, cfg.perSession);
        selection = { cards, due: due.slice(0, MAX_DUE_PER_SESSION), fresh: newCards };
        status.textContent = "";
        const total = selection.due.length + selection.fresh.length;
        const parts = [];
        parts.push(`<strong>${fmt(cards.length)}</strong> ${cards.length === 1 ? "word matches" : "words match"} in ${esc(passageLabel(cfg))}.`);
        parts.push(`${fmt(fresh.length)} new, ${fmt(due.length)} due for review, ${fmt(later + waiting)} scheduled for later.`);
        if (total) parts.push(`This session: <strong>${plural(total, "card")}</strong>.`);
        else if (cards.length) parts.push("Nothing is due right now. Raise the number of new words per session, or come back later.");
        else parts.push("Try lowering the minimum number of uses.");
        summary.innerHTML = parts.join(" ");
        start.disabled = total === 0;
    } catch (e) {
        if (token !== calcToken) return;
        summary.textContent = "";
        status.className = "status err";
        status.textContent = e.message;
    }
}

/* ------------------------------------------------------------------ study session */

function startSession() {
    if (!selection) return;
    const queue = [...selection.due, ...selection.fresh].map((c) => ({ ...c, retry: false }));
    session = {
        cfg: { ...cfg }, label: passageLabel(cfg), queue, total: queue.length, resolved: 0,
        known: 0, missed: [], history: [], finished: false, start: Date.now(), xp: 0, events: [], earned: [],
    };
    track("session_start", { lang: cfg.lang, mode: cfg.mode, basis: cfg.basis, whole_testament: cfg.scope === "all", cards: queue.length });
    location.hash = "#/study";
}

let flipped = false;
let busy = false;
let verseCache = new WeakMap();
let keyHandler = null;

function teardownStudy() {
    if (keyHandler) { document.removeEventListener("keydown", keyHandler); keyHandler = null; }
}

function renderStudy() {
    app.innerHTML = `
    <div class="study-top">
        <div class="bar" role="progressbar" aria-label="Session progress" id="bar"><i style="width:0%"></i></div>
        <span class="count" id="count"></span>
    </div>
    <div class="card-wrap"><div class="card" id="card" role="button" tabindex="0"></div></div>
    <p class="tap-hint" id="hint"></p>
    <div class="grade-row">
        <button type="button" class="btn miss" id="miss" disabled>&#10007; Didn't know</button>
        <button type="button" class="btn know" id="know" disabled>&#10003; Knew it</button>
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

function dirLang(lang) { return lang === "heb" ? 'dir="rtl" lang="he"' : 'lang="grc"'; }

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
    if (session.cfg.scope !== "all") {
        out.push(`<li>${plural(c.passFreq, "time")} in ${esc(session.label)}</li>`);
    }
    if (c.form !== undefined && c.formFreq > 1) out.push(`<li>This exact form: ${plural(c.formFreq, "time")} in the passage</li>`);
    return out.join("");
}

function backHtml(c) {
    const pos = posLabel(c.lang, c.lex);
    const key = esc(strongs(c.lex.k));
    let head, extra = "";
    if (c.form !== undefined) {
        head = `<p class="word mid" ${dirLang(c.lang)}>${esc(c.form)}</p>
                <p class="gloss">${esc(c.lex.g)}</p>
                <p class="ref-line">from ${`<span ${dirLang(c.lang)}>${esc(c.lex.l)}</span>`}</p>`;
        const parse = decode(c.lang, c.gram);
        extra = `<li><b>In this verse:</b> &ldquo;${esc(c.eng)}&rdquo;</li>${parse && parse !== pos ? `<li><b>Form:</b> ${esc(parse)}</li>` : ""}`;
    } else {
        head = `<p class="word mid" ${dirLang(c.lang)}>${esc(c.lex.l)}</p>
                <p class="gloss">${esc(c.lex.g)}</p>`;
    }
    return `${tagsHtml(c)}${head}
        <ul class="facts">${extra}${pos ? `<li><b>Part of speech:</b> ${esc(pos)}</li>` : ""}${freqFacts(c)}
        <li class="muted small">Strong's ${key}</li></ul>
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
    flipped = false;
    el.className = "card";
    el.style.transform = "";
    el.innerHTML = frontHtml(c);
    $("#hint").textContent = "Tap the card to flip it";
    $("#miss").disabled = true;
    $("#know").disabled = true;
    $("#undo").disabled = !session.history.length;
    updateProgress();
    busy = false;
}

function flip() {
    if (busy || !session || !session.queue.length) return;
    const el = $("#card");
    const c = session.queue[0];
    if (flipped) {
        flipped = false;
        el.innerHTML = frontHtml(c);
        $("#hint").textContent = "Tap the card to flip it";
        $("#miss").disabled = true;
        $("#know").disabled = true;
        return;
    }
    flipped = true;
    el.innerHTML = backHtml(c);
    $("#hint").textContent = "Swipe right if you knew it, left if you didn't";
    $("#miss").disabled = false;
    $("#know").disabled = false;
    fillVerse(c, c);
}

function attachSwipe(el) {
    let sx = 0, sy = 0, dx = 0, id = null, dragging = false;
    el.addEventListener("pointerdown", (e) => {
        if (busy) return;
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
            el.classList.toggle("tint-right", flipped && dx > 40);
            el.classList.toggle("tint-left", flipped && dx < -40);
        }
    });
    const end = (e) => {
        if (id !== e.pointerId) return;
        id = null;
        el.classList.remove("dragging", "tint-right", "tint-left");
        if (dragging) {
            dragging = false;
            if (flipped && Math.abs(dx) > 90) { gradeCard(dx > 0, true); return; }
            el.style.transform = "";
            if (!flipped) {
                el.classList.add("nudge");
                $("#hint").textContent = "Flip the card first (tap it), then swipe";
                setTimeout(() => el.classList.remove("nudge"), 320);
            }
        } else if (e.type === "pointerup" && Math.abs(e.clientX - sx) < 10 && Math.abs(e.clientY - sy) < 10) {
            flip();
        }
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
}

async function gradeCard(known, bySwipe) {
    if (!flipped || busy || !session || !session.queue.length) return;
    busy = true;
    const el = $("#card");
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
    track("card_graded", { result: known ? "known" : "missed", mode: session.cfg.mode, lang: session.cfg.lang, input: bySwipe ? "swipe" : "button" });
    el.style.transform = "";
    el.classList.add(known ? "fly-right" : "fly-left");
    setTimeout(() => (session && location.hash === "#/study" ? showCard() : null), 190);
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
    <button type="button" class="btn block" id="done">Back to choices</button>`;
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

async function renderProgress() {
    app.innerHTML = `<h2>Progress and backup</h2>${heroHtml()}${gameHtml()}<div class="panel" id="stats"><span class="spinner"></span> Loading&hellip;</div>
    <section class="panel">
        <h3>Back up your progress</h3>
        <p class="muted small">Your progress is saved only on this device. Save a backup file to move it to another device or keep it safe.</p>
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
        <p class="muted small">Books you study are saved on this device automatically. To save everything now (about 6 MB of text after compression), choose below.</p>
        <div class="row">
            <button type="button" class="btn" data-offline="heb">Save Hebrew OT</button>
            <button type="button" class="btn" data-offline="grk">Save Greek NT</button>
        </div>
        <p class="status" id="off-status"></p>
    </section>
    <section class="panel">
        <h3>About and privacy</h3>
        <p><strong>Privacy.</strong> Bible Vocab uses Google Analytics to count visits and see which features get used, so the app can be improved. You don't need an account, and nothing you type into the app is collected. Your data will never be sold or given away.</p>
        <p class="small muted"><strong>Word data.</strong> Hebrew and Greek texts, word forms, grammar and the Greek glosses are from <a href="https://www.stepbible.org/" target="_blank" rel="noopener">STEP Bible</a> (STEPBible.org), created by Tyndale House, Cambridge, and licensed <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; see <a href="https://STEPBible.github.io/STEPBible-Data" target="_blank" rel="noopener">STEPBible-Data</a>. The Hebrew text is the Leningrad Codex, prepared by the <a href="https://github.com/openscriptures/morphhb" target="_blank" rel="noopener">OpenScriptures Hebrew Bible</a> project. Hebrew meanings come from the <a href="https://github.com/openscriptures/HebrewLexicon" target="_blank" rel="noopener">OpenScriptures Hebrew Lexicon</a> (built on Brown-Driver-Briggs and Strong's), with some hand-written glosses and English renderings from the STEPBible text. Prefixes and suffixes were joined to their words, and the NA28 text is used for Greek.</p>
        <p class="small muted">Free, with no ads. If it helps you, the heart at the top is the way to support it.</p>
    </section>`;
    renderStats();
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
    const by = { heb: 0, grk: 0 };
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
        <p class="muted small">Hebrew cards: ${fmt(by.heb)}. Greek cards: ${fmt(by.grk)}.${Store.persistent ? "" : " This browser could not use its main storage; progress is kept in a smaller fallback."}</p>`
        : `<p class="muted">No progress yet. Pick a passage on the first screen and start a session.</p>`;
}

async function exportBackup() {
    const data = await Store.exportAll();
    data.game = Game.exportData();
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
    if (!confirm("Erase all your Bible Vocab progress on this device? This can't be undone. (Tip: save a backup file first.)")) return;
    await Store.clearAll();
    Game.reset();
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
        st.textContent = `${lang === "heb" ? "Hebrew Old Testament" : "Greek New Testament"} saved on this device.`;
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
    normalizeScope();
    initServiceWorker();
    route();
}
main();
