// Motivation helpers: points (XP), levels, a daily goal, streaks and badges.
// Everything is kept on this device in one small record (localStorage "bv:game") and is
// included in the backup file. Nothing here is sent anywhere.

import { lsGet, lsSet } from "./store.js";

export const XP_KNOWN = 10;     // a card you knew the first time it came up
export const XP_MISSED = 2;     // trying still counts
export const XP_SESSION = 20;   // finishing a session with at least 5 cards
export const GOAL_CHOICES = [5, 10, 20, 50];
const MAX_FREEZES = 2;
const KEEP_DAYS = 400;

/** Level n starts at 50 * n * (n - 1) points: 100, 300, 600, 1000, ... */
export const levelStart = (n) => 50 * n * (n - 1);
export function levelFor(xp) {
    let n = 1;
    while (xp >= levelStart(n + 1)) n++;
    return n;
}
const TITLES = ["Beginner", "Learner", "Reader", "Student", "Translator", "Interpreter", "Scholar", "Exegete", "Master of words", "Sage"];
export const levelTitle = (n) => TITLES[Math.min(TITLES.length, Math.ceil(n / 3)) - 1];

export const BADGES = [
    { id: "first", name: "First step", desc: "Grade your first card", icon: "🌱" },
    { id: "words25", name: "25 words", desc: "Start 25 different words", icon: "📖" },
    { id: "words100", name: "100 words", desc: "Start 100 different words", icon: "📚" },
    { id: "words500", name: "500 words", desc: "Start 500 different words", icon: "🏛️" },
    { id: "words1000", name: "1,000 words", desc: "Start 1,000 different words", icon: "🏆" },
    { id: "mature25", name: "Well rooted", desc: "25 words remembered for 3+ weeks", icon: "🌳" },
    { id: "streak3", name: "3-day streak", desc: "Study 3 days in a row", icon: "🔥" },
    { id: "streak7", name: "Week streak", desc: "Study 7 days in a row", icon: "🔥" },
    { id: "streak30", name: "Month streak", desc: "Study 30 days in a row", icon: "🔥" },
    { id: "streak100", name: "100-day streak", desc: "Study 100 days in a row", icon: "🔥" },
    { id: "perfect", name: "Flawless", desc: "A session of 10+ cards with no misses", icon: "✨" },
    { id: "goal7", name: "Goal getter", desc: "Reach your daily goal 7 times", icon: "🎯" },
    { id: "level5", name: "Level 5", desc: "Reach level 5", icon: "⭐" },
    { id: "level10", name: "Level 10", desc: "Reach level 10", icon: "🌟" },
];

export const dayKey = (d = new Date()) =>
    d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const dayDiff = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000);
const addDays = (key, n) => { const d = new Date(key + "T12:00:00"); d.setDate(d.getDate() + n); return dayKey(d); };

const blank = () => ({ xp: 0, goal: 10, best: 0, streak: 0, last: "", freezes: 1, goalDays: 0, sessions: 0, badges: {}, days: {} });
let state = { ...blank(), ...lsGet("game", {}) };
const save = () => lsSet("game", state);

export const Game = {
    get() { return state; },
    level() { return levelFor(state.xp); },
    today() { return state.days[dayKey()] || 0; },
    setGoal(n) { state.goal = n; save(); },

    /** Streak as it stands today (it resets only if a whole day was missed with no rest day left). */
    streakNow() {
        if (!state.last) return 0;
        const gap = dayDiff(state.last, dayKey());
        if (gap <= 1) return state.streak; // also covers a clock set back
        return gap - 1 <= state.freezes ? state.streak : 0;
    },
    studiedToday() { return state.last === dayKey(); },

    /**
     * Call once for each card graded (not for the retry of a missed card).
     * Returns a delta for undo() and the events to celebrate.
     */
    grade(known) {
        const t = dayKey();
        const before = { xp: state.xp, level: levelFor(state.xp) };
        const delta = { xp: known ? XP_KNOWN : XP_MISSED, day: t, snap: null };
        // snapshot for undo
        delta.snap = { streak: state.streak, last: state.last, freezes: state.freezes, best: state.best, goalDays: state.goalDays };
        const events = [];
        state.xp += delta.xp;
        const prevToday = state.days[t] || 0;
        state.days[t] = prevToday + 1;
        if (state.last !== t) {
            const gap = state.last ? dayDiff(state.last, t) : 0;
            if (!state.last) state.streak = 1;
            else if (gap < 0) { /* clock set back or a newer backup: keep the streak as it is */ }
            else if (gap === 1) state.streak += 1;
            else if (gap - 1 <= state.freezes) { state.freezes -= gap - 1; state.streak += 1; events.push({ type: "rest", days: gap - 1 }); }
            else state.streak = 1;
            if (gap >= 0) state.last = t;
            if (state.streak > state.best) state.best = state.streak;
            if (state.streak > 1 && state.streak % 7 === 0 && state.freezes < MAX_FREEZES) { state.freezes++; events.push({ type: "freeze" }); }
            if (gap >= 0) events.push({ type: "streak", days: state.streak });
        }
        if (prevToday + 1 === state.goal && state.goalDay !== t) { state.goalDays++; state.goalDay = t; events.push({ type: "goal" }); }
        const lv = levelFor(state.xp);
        if (lv > before.level) events.push({ type: "level", level: lv });
        this.prune();
        save();
        return { delta, events };
    },

    undo(delta) {
        if (!delta) return;
        state.xp = Math.max(0, state.xp - delta.xp);
        const n = (state.days[delta.day] || 1) - 1;
        if (n > 0) state.days[delta.day] = n; else delete state.days[delta.day];
        if (delta.snap && state.days[delta.day] === undefined) Object.assign(state, delta.snap);
        if (delta.snap && state.goal && n + 1 === state.goal) state.goalDays = Math.max(0, state.goalDays - 1);
        save();
    },

    /** Bonus when a session ends. */
    finish(cards, missed) {
        const events = [];
        if (cards >= 5) {
            const before = levelFor(state.xp);
            state.xp += XP_SESSION;
            events.push({ type: "bonus", xp: XP_SESSION });
            const lv = levelFor(state.xp);
            if (lv > before) events.push({ type: "level", level: lv });
        }
        state.sessions++;
        if (cards >= 10 && missed === 0 && !state.badges.perfect) {
            state.badges.perfect = Date.now();
            events.push({ type: "badge", badge: BADGES.find((b) => b.id === "perfect") });
        }
        save();
        return events;
    },

    /** Award badges from the current numbers; returns the ones newly earned. */
    checkBadges(stats) {
        const have = state.badges;
        const earned = [];
        const give = (id, ok) => { if (ok && !have[id]) { have[id] = Date.now(); earned.push(BADGES.find((b) => b.id === id)); } };
        const s = Math.max(state.best, state.streak);
        give("first", stats.started >= 1);
        give("words25", stats.started >= 25);
        give("words100", stats.started >= 100);
        give("words500", stats.started >= 500);
        give("words1000", stats.started >= 1000);
        give("mature25", stats.mature >= 25);
        give("streak3", s >= 3);
        give("streak7", s >= 7);
        give("streak30", s >= 30);
        give("streak100", s >= 100);
        give("goal7", state.goalDays >= 7);
        give("level5", this.level() >= 5);
        give("level10", this.level() >= 10);
        if (earned.length) save();
        return earned;
    },

    prune() {
        const keys = Object.keys(state.days).sort();
        while (keys.length > KEEP_DAYS) delete state.days[keys.shift()];
    },

    /** The last 7 days, oldest first: [{key, label, n}] */
    week() {
        const out = [];
        const today = dayKey();
        for (let i = 6; i >= 0; i--) {
            const key = addDays(today, -i);
            out.push({ key, label: new Date(key + "T12:00:00").toLocaleDateString(undefined, { weekday: "narrow" }), n: state.days[key] || 0, today: i === 0 });
        }
        return out;
    },

    exportData() { return state; },

    /** Merge a backup: keep the larger counts and every badge from both. */
    importData(g, { keepGoal = false } = {}) {
        if (!g || typeof g !== "object") return;
        const mine = state;
        state = {
            ...mine,
            xp: Math.max(mine.xp, Math.min(1e9, +g.xp || 0)),
            best: Math.max(mine.best, Math.min(1e5, +g.best || 0)),
            goalDays: Math.max(mine.goalDays, Math.min(1e5, +g.goalDays || 0)),
            sessions: Math.max(mine.sessions, Math.min(1e6, +g.sessions || 0)),
            badges: { ...(g.badges || {}), ...mine.badges },
            goal: !keepGoal && GOAL_CHOICES.includes(+g.goal) ? +g.goal : mine.goal,
            days: {},
        };
        for (const [k, v] of Object.entries(g.days || {})) if (/^\d{4}-\d{2}-\d{2}$/.test(k)) state.days[k] = Math.max(0, Math.floor(+v) || 0);
        for (const [k, v] of Object.entries(mine.days)) state.days[k] = Math.max(state.days[k] || 0, v);
        if (/^\d{4}-\d{2}-\d{2}$/.test(g.last || "") && g.last > (mine.last || "")) { state.last = g.last; state.streak = +g.streak || 0; state.freezes = +g.freezes || 0; }
        save();
    },

    reset() { state = blank(); save(); },
};
