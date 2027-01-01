// The interval is measured from the day the answer was given, not the planned date.
// Only the relearning delay is elapsed time (including across midnight or DST).
export const intervals = [1, 3, 7, 14, 30, 60] as const;
export const grades = ['again', 'hard', 'good'] as const;
export type Grade = typeof grades[number];
export type ReviewState = {
    at: number; due: number; known: boolean; streak: number;
    grade?: Grade | 'new'; level?: number; hinted?: boolean; answeredAt?: number;
};
export const localDay = (at: number, days = 0) => {
    const d = new Date(at);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
};
export const fresh = (state?: ReviewState) => !state || state.grade === 'new' || state.due === 0;
export const answered = (s: ReviewState) => s.answeredAt ?? s.at;
export const missed = (s?: ReviewState) => !!s && !fresh(s) && (s.grade ? s.grade === 'again' : !s.known);
const validTime = (n?: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 8640000000000000;

// Whitelist imported and synchronized fields. Legacy records keep their original due date.
export function cleanReview(s?: ReviewState): ReviewState | undefined {
    if (!s || !validTime(s.at) || !validTime(s.due) || !Number.isSafeInteger(s.streak) || s.streak < 0) { return; }
    const value: ReviewState = { at: s.at, due: s.due, known: !!s.known, streak: s.streak };
    if (s.grade === 'new' && s.due === 0) { value.grade = 'new'; }
    else if (s.grade && s.grade !== 'new' && grades.includes(s.grade)) { value.grade = s.grade; }
    if (typeof s.level === 'number' && Number.isInteger(s.level) && s.level >= 0 && s.level < intervals.length) { value.level = s.level; }
    if (s.hinted === true) { value.hinted = true; }
    if (validTime(s.answeredAt) && s.answeredAt <= s.at) { value.answeredAt = s.answeredAt; }
    return value;
}

export function schedule(previous: ReviewState | undefined, grade: Grade, now: number, hinted = false): ReviewState {
    if (hinted && grade === 'good') { throw Error('HINT'); }
    const old = fresh(previous) ? undefined : previous;
    const level = Math.min(intervals.length - 1, old?.level ?? old?.streak ?? 0);
    const twice = old && missed(old) && localDay(answered(old)) === localDay(now);
    const due = grade === 'again' && !twice ? now + 600000 : localDay(now, grade === 'good' ? intervals[level] : 1);
    const at = Math.max(now, (previous?.at ?? -1) + 1);
    return {
        at, due, grade, known: grade !== 'again',
        streak: grade === 'good' ? (old?.streak ?? 0) + 1 : 0,
        level: grade === 'again' ? 0 : grade === 'hard' ? Math.max(0, level - 1) : Math.min(level + 1, intervals.length - 1),
        ...(hinted && { hinted: true }), ...(at !== now && { answeredAt: now })
    };
}

// A revert needs its own version, even when the previous state was an unreviewed word.
// Otherwise merging an already uploaded answer would bring that answer back.
export function restoreReview(previous: ReviewState | undefined, current: ReviewState, now: number): ReviewState {
    const at = Math.max(now, current.at + 1);
    if (!previous || fresh(previous)) { return { at, due: 0, known: false, streak: 0, grade: 'new' }; }
    return { ...previous, at, answeredAt: answered(previous) };
}

export function preview(previous: ReviewState | undefined, grade: Grade, now: number) {
    const first = schedule(previous, grade, Math.max(previous?.due ?? 0, now));
    const second = schedule(first, 'good', first.due);
    return [first, second, schedule(second, 'good', second.due)];
}
