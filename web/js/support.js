// Support heart and its occasional, dismissible callout (same cadence and wording as
// Let's Sing, DA-Tool and BibleSearch). Never on a first visit; first appears after
// 10 visits or 3 days of use, then about every 24 days after "Maybe later" (max 5).

import { lsGet, lsSet } from "./store.js";

export function track(name, params = {}) {
    if (typeof gtag === "function") gtag("event", name, params);
}

const store = { get: lsGet, set: lsSet };
const SUPPORT_DAY_MS = 20 * 60 * 60 * 1000;
const FIRST_VISITS = 10;
const FIRST_DAYS = 3;
const RESHOW_DAYS = 24;
const MAX_LATER = 5;

export function initSupport() {
    const callout = document.getElementById("support-callout");
    const link = document.getElementById("support");

    function trackUsage() {
        if (store.get("supportDismissedForever", false) || store.get("supportActed", false)) return;
        const visits = store.get("supportVisits", 0) + 1;
        store.set("supportVisits", visits);
        let days = store.get("supportDaysUsed", 0);
        const today = new Date().toISOString().slice(0, 10);
        if (store.get("supportLastDayUsed", "") !== today) {
            days += 1;
            store.set("supportDaysUsed", days);
            store.set("supportLastDayUsed", today);
        }
        if (store.get("supportMaybeLaterCount", 0) >= MAX_LATER) return;
        const lastShown = store.get("supportLastShown", 0);
        const due = lastShown === 0
            ? visits >= FIRST_VISITS || days >= FIRST_DAYS
            : Date.now() - lastShown >= RESHOW_DAYS * SUPPORT_DAY_MS;
        if (due) setTimeout(show, 1500);
    }

    function show() {
        callout.classList.add("open");
        store.set("supportLastShown", Date.now());
        track("support_callout_shown");
        setTimeout(() => document.addEventListener("click", outside), 0);
    }

    function outside(e) {
        if (callout.contains(e.target) || link.contains(e.target)) return;
        callout.classList.remove("open");
        document.removeEventListener("click", outside);
    }

    function dismiss(mode) {
        callout.classList.remove("open");
        document.removeEventListener("click", outside);
        if (mode === "forever") store.set("supportDismissedForever", true);
        else if (mode === "later") store.set("supportMaybeLaterCount", store.get("supportMaybeLaterCount", 0) + 1);
        else if (mode === "acted") store.set("supportActed", true);
        if (mode === "forever" || mode === "later") track("support_callout_dismiss", { choice: mode });
    }

    link.addEventListener("click", () => {
        track("support_click", { source: "heart" });
        dismiss("acted");
    });
    callout.querySelector('[data-support="acted"]').addEventListener("click", () =>
        track("support_click", { source: "callout" })
    );
    callout.querySelectorAll("[data-support]").forEach((el) =>
        el.addEventListener("click", () => dismiss(el.dataset.support))
    );
    trackUsage();
}
