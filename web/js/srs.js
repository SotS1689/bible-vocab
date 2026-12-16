// Spaced repetition with two grades (knew it / didn't), SM-2 style.
// A card record: { id, ease, interval (days), due (ms), reps, lapses, seen (ms), updated (ms) }.
// `updated` changes on every grade so a future sync can merge by "latest wins".

const DAY = 24 * 60 * 60 * 1000;
export const MIN_EASE = 1.3;
export const START_EASE = 2.5;

export function newCard(id, now = Date.now()) {
    return { id, ease: START_EASE, interval: 0, due: 0, reps: 0, lapses: 0, seen: 0, updated: now };
}

/** Returns the updated card after a grade. `known` is true for swipe right. */
export function grade(card, known, now = Date.now()) {
    const c = { ...card, seen: now, updated: now };
    if (known) {
        c.reps = card.reps + 1;
        if (c.reps === 1) c.interval = 1;
        else if (c.reps === 2) c.interval = 3;
        else c.interval = Math.max(card.interval + 1, Math.round(card.interval * card.ease));
        c.ease = Math.min(3.0, card.ease + 0.05);
        c.due = now + c.interval * DAY;
    } else {
        c.reps = 0;
        c.lapses = card.lapses + 1;
        c.interval = 0;
        c.ease = Math.max(MIN_EASE, card.ease - 0.2);
        c.due = now + 10 * 60 * 1000; // due again in ten minutes
    }
    return c;
}

export function isDue(card, now = Date.now()) {
    return !!card && card.due > 0 && card.due <= now;
}

/** "new" (never graded), "learning" (missed lately, no successful review), "young" (< 21 days), "mature". */
export function stage(card) {
    if (!card || (card.reps === 0 && card.lapses === 0 && !card.seen)) return "new";
    if (card.reps === 0) return "learning";
    return card.interval >= 21 ? "mature" : "young";
}

/** Human text for the next review gap. */
export function intervalText(days) {
    if (days < 1) return "soon";
    if (days === 1) return "tomorrow";
    if (days < 30) return `in ${days} days`;
    const months = Math.round(days / 30);
    return months <= 1 ? "in a month" : `in ${months} months`;
}
