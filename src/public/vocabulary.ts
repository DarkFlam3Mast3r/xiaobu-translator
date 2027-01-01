import { fresh, missed, localDay, type ReviewState } from './study';
import db, { markPending, DB_STORE_COLLECTION as WORDS, DB_STORE_LOOKUP_HISTORY as HISTORY, readRequest, type StoreCollectionValue as Word } from './sc-indexed-db';
import { cleanAddress } from './lookup-policy';

export const wordKey = (word: string) => /^[A-Z][a-z'-]+$/.test(word.trim()) ? word.trim().toLowerCase() : word.trim();
export const spellings = (word: string) => {
    const key = wordKey(word);
    return /^[a-z][a-z'-]+$/.test(key) ? [key, key[0].toUpperCase() + key.slice(1)] : [key];
};
export const findWord = async (store: IDBObjectStore, text: string): Promise<Word | undefined> => {
    const options = [...new Set([text.trim(), ...spellings(text)])];
    const rows = await Promise.all(options.map(key => readRequest<Word | undefined>(store.get(key))));
    return rows.find(Boolean);
};

type Edit = { tag: string } | { remove: string } | { note?: string; previousNote: string | undefined };
export const patchWord = (text: string, change: Edit) => db.withTransaction([WORDS], 'readwrite', async tx => {
    const store = tx.objectStore(WORDS);
    const value: Word | undefined = await readRequest(store.get(text));
    if (!value) { throw Error('MISSING'); }
    if ('previousNote' in change) {
        if (value.note !== change.previousNote && value.note !== change.note) { throw Error('CONFLICT'); }
        if (change.note === undefined) { delete value.note; }
        else { value.note = change.note; }
    } else if ('tag' in change) { value.tags = [...new Set([...(value.tags ?? []), change.tag])]; }
    else if ('remove' in change) { value.tags = value.tags?.filter(t => t !== change.remove); }
    store.put(value);
    markPending(tx,'word',value.text);
    return value;
}, {metadataOnly:true});

export const removeTag = (texts: string[], tag: string) => db.withTransaction([WORDS], 'readwrite', tx => {
    const store = tx.objectStore(WORDS);
    return Promise.all(texts.map(async text => {
        const value: Word | undefined = await readRequest(store.get(text));
        if (value?.tags?.includes(tag)) { markPending(tx,'word',text); store.put({ ...value, tags: value.tags.filter(t => t !== tag) }); }
    }));
}, {metadataOnly:true});

// Older imports could create a second row differing only in initial case.
// Preserve independent notes before assigning a shared cloud identifier.
export function combineDuplicateWords(first:Word,second:Word):Word {
    const notes = [first.note,second.note].filter((value):value is string=>!!value);
    const note = [...new Set(notes.flatMap(n=>n.split('\n\n——\n\n')))].join('\n\n——\n\n');
    const translations = new Map([...second.translations,...first.translations].map(item=>[item.source,item]));
    return {
        ...first, note:note||undefined, translations:[...translations.values()],
        tags:[...new Set([...(first.tags??[]),...(second.tags??[])])],
        origin:first.origin??second.origin,
        review:(second.review?.at??0)>(first.review?.at??0)?second.review:first.review
    };
}

export const mergeVocabulary = (words: Word[]) => db.withTransaction([WORDS], 'readwrite', async tx => {
    const store = tx.objectStore(WORDS);
    for (const item of words) {
        const old = await findWord(store,item.text);
        const next = { ...item };
        if (next.origin) {
            const pageUrl = cleanAddress(next.origin.pageUrl);
            if (pageUrl && typeof next.origin.createdAt === 'number') { next.origin = { ...next.origin, pageUrl }; }
            else { delete next.origin; }
        }
        markPending(tx,'word',old?.text??next.text);
        if (!old) { store.add(next); continue; }
        if (old.text!==next.text) {store.put(combineDuplicateWords(old,next));continue;}
        const translations = [...old.translations, ...next.translations.filter(t => !old.translations.some(prev => prev.source === t.source))];
        store.put({ ...next, ...old, translations, review: (next.review?.at ?? 0) > (old.review?.at ?? 0) ? next.review : old.review, tags: [...new Set([...(old.tags ?? []), ...(next.tags ?? [])])] });
    }
});

export type Activity = { total: number; recent: number; days: number; latest: number; previous: number };
export const dayTime = (time: number) => new Date(time).setHours(0, 0, 0, 0);
export const activityFor = (texts?: string[], since = Date.now() - 30 * 86400000) => db.withTransaction([HISTORY], 'readonly', async tx => {
    const index = tx.objectStore(HISTORY).index('text-time');
    const byWord = new Map<string, Activity>();
    const seen = new Map<string, Set<number>>();
    const scan = (range?: IDBKeyRange) => new Promise<void>((resolve, reject) => {
        const req = index.openKeyCursor(range);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) { resolve(); return; }
            const [text, at] = cursor.key as [string, number];
            const key = wordKey(text);
            let stats = byWord.get(key);
            if (!stats) {
                stats = { total: 0, recent: 0, days: 0, latest: 0, previous: 0 };
                byWord.set(key, stats);
                seen.set(key, new Set());
            }
            stats.total++;
            if (at >= stats.latest) { stats.previous = stats.latest; stats.latest = at; }
            else { stats.previous = Math.max(stats.previous, at); }
            if (at >= since) {
                stats.recent++;
                stats.days = seen.get(key)!.add(dayTime(at)).size;
            }
            cursor.continue();
        };
    });
    if (texts) {
        await Promise.all([...new Set(texts.flatMap(spellings))].map(text => scan(IDBKeyRange.bound([text], [text, []]))));
    } else { await scan(); }
    return byWord;
});

export function activityChanged(text?: string) {
    if (typeof chrome === 'undefined' || !chrome.runtime?.id) { return; }
    const channel = new BroadcastChannel('xb-activity');
    channel.postMessage(text ? wordKey(text) : null);
    channel.close();
}

export function reviewOrder(a: Word, b: Word, counts: Map<string,Activity>) {
    const x = counts.get(wordKey(a.text));
    const y = counts.get(wordKey(b.text));
    return (y?.days ?? 0) - (x?.days ?? 0) || (y?.recent ?? 0) - (x?.recent ?? 0)
        || (y?.total ?? 0) - (x?.total ?? 0) || b.date - a.date;
}

// Compare inside the same transaction as the write. Edits to tags and notes are independent.
export function writeReview(snapshot: Word, next: ReviewState, stamp?: string) {
    return db.withTransaction([WORDS], 'readwrite', async tx => {
        const store = tx.objectStore(WORDS);
        const current = await readRequest<Word | undefined>(store.get(snapshot.text));
        if (!current || current.date !== snapshot.date || current.review?.at !== snapshot.review?.at ||
            current.review?.due !== snapshot.review?.due || next.at <= (current.review?.at ?? -1)) {
            throw Error('CONFLICT');
        }
        const updated = { ...current, review: next };
        store.put(updated);
        markPending(tx, 'word', current.text);
        return updated;
    }, { metadataOnly: true, stamp });
}

export function studyPlan(words: Word[], counts: Map<string,Activity>, now: number) {
    const queue: Word[] = [];
    const days: Word[][] = Array.from({length:7}, () => []);
    const boundaries = Array.from({length:8}, (_, i) => localDay(now, i + 1));
    let earliest = Infinity;
    let total = 0;
    const group = (w:Word) => fresh(w.review) ? 2 : missed(w.review) ? 0 : 1;
    const compare = (a:Word,b:Word) => group(a)-group(b) || (a.review?.due ?? 0)-(b.review?.due ?? 0)
        || reviewOrder(a,b,counts);
    for (const w of words) {
        const due = w.review?.due ?? 0;
        if (due > now) {
            earliest = Math.min(earliest, due);
            if (due >= boundaries[0] && due < boundaries[7]) {
                days[boundaries.findIndex(t => t > due)-1].push(w);
            }
            continue;
        }
        total++;
        const pos = queue.findIndex(other => compare(w,other) < 0);
        if (pos >= 0) { queue.splice(pos,0,w); }
        else if (queue.length < 10) { queue.push(w); }
        if (queue.length > 10) { queue.pop(); }
    }
    return { queue, total, earliest, days };
}

export function repeatedCandidates(words: Word[], counts: Map<string,Activity>) {
    const saved = new Set(words.map(w => wordKey(w.text)));
    const list: { text: string; stats: Activity }[] = [];
    for (const [text, stats] of counts) {
        if (stats.days < 3 || saved.has(text) || text.length > 80 || text.includes('\n')) { continue; }
        list.push({ text, stats });
        list.sort((a,b) => b.stats.days-a.stats.days || b.stats.recent-a.stats.recent || b.stats.latest-a.stats.latest);
        if (list.length > 3) { list.pop(); }
    }
    return list;
}
