import { activityChanged, activityFor, findWord, spellings, wordKey } from './vocabulary';
import type { OriginInfo } from './lookup-policy';
import type { TranslateResult, Translation } from '../types';
import scIndexedDB, { markPending, DB_STORE_COLLECTION, DB_STORE_LOOKUP_HISTORY, readRequest, type StoreCollectionValue } from './sc-indexed-db';

export type LookupContext = 'page' | 'popup' | 'window';

export type LookupInput = {
    id: string;
    text: string;
    source: string;
    result: TranslateResult;
    createdAt: number;
    context: LookupContext;
    epoch?: string;
    sentence?: string;
    pageTitle?: string;
    pageUrl?: string;
};

export type LookupEntry = LookupInput & { site: string };
export type LookupCursor = { createdAt: number; id: string };
export type LookupPage = { entries: LookupEntry[]; next: LookupCursor | null };
export type LookupCounts = { total: number; recent: number };

export const lookupHistorySetting = 'lookupHistoryEnabled';
const lastTime = Number.MAX_SAFE_INTEGER;
const lastId = '\uffff';

const parsePage = (value: string | undefined) => {
    if (!value) { return undefined; }
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') { return undefined; }
        url.username = '';
        url.password = '';
        return url;
    }
    catch { return undefined; }
};

export const recordLookup = (input: LookupInput): Promise<boolean> => {
    const text = input.text.trim();
    if (!text || !input.id || !Number.isSafeInteger(input.createdAt) || input.createdAt < 1 || !input.result.result.some(part => part.trim())) {
        return Promise.resolve(false);
    }

    const url = parsePage(input.pageUrl);
    const entry: LookupEntry = {
        ...input, text, site: url?.hostname ?? '', pageUrl: url?.href,
        pageTitle: url ? input.pageTitle?.trim() || url.hostname : undefined
    };

    return scIndexedDB.withTransaction([DB_STORE_LOOKUP_HISTORY], 'readwrite', async transaction => {
        const store = transaction.objectStore(DB_STORE_LOOKUP_HISTORY);
        if (await readRequest(store.getKey(entry.id))) { return false; }
        store.add(entry);
        markPending(transaction,'history',entry.id);
        return true;
    }).then(saved => { if (saved) { activityChanged(text); } return saved; });
};

type LookupFilters = { site?: string; search?: string; text?: string; before?: LookupCursor; limit?: number; signal?: AbortSignal };

export const queryLookups = async (filters: LookupFilters = {}): Promise<LookupPage> => {
    const { text = '', limit = 60 } = filters;
    if (!text || spellings(text).length === 1) { return scanLookups(filters); }
    const pages = await Promise.all(spellings(text).map(word => scanLookups({ ...filters, text: word })));
    const sorted = pages.flatMap(page => page.entries).sort((a,b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
    const entries = sorted.slice(0, Math.min(200, Math.max(1, limit)));
    const last = entries.at(-1);
    return { entries, next: last && (sorted.length > entries.length || pages.some(page => page.next))
        ? { createdAt: last.createdAt, id: last.id } : null };
};

const scanLookups = ({ site = '', search = '', text = '', before, limit = 60, signal }: LookupFilters): Promise<LookupPage> => {
    const pageSize = Math.min(Math.max(1, Math.floor(limit)), 200);
    const needle = search.trim().toLowerCase();
    const prefix = site ? [site] : text ? [text] : [];
    const lower = [...prefix, 0, ''];
    const upper = [...prefix, before?.createdAt ?? lastTime, before?.id ?? lastId];
    const range = IDBKeyRange.bound(lower, upper, false, !!before);
    const indexName = site ? 'site-time' : text ? 'text-time' : 'time';

    const matches = (entry: LookupEntry) => (!text || entry.text === text) &&
        (!needle || [entry.text, entry.pageTitle, entry.pageUrl, entry.sentence, ...entry.result.result]
            .some(value => value?.toLowerCase().includes(needle)));
    const entries: LookupEntry[] = [];
    const nextPage = () => {
        const last = entries[entries.length - 1];
        return { entries, next: { createdAt: last.createdAt, id: last.id } };
    };

    return scIndexedDB.withTransaction([DB_STORE_LOOKUP_HISTORY], 'readonly', async transaction => {
        const index = transaction.objectStore(DB_STORE_LOOKUP_HISTORY).index(indexName) as IDBIndex & {
            getAllRecords?: (options: {query:IDBKeyRange;direction:'prev';count:number}) =>
                IDBRequest<{value:LookupEntry;key:IDBValidKey}[]>;
        };
        if (index.getAllRecords) {
            let query=range;
            const count=needle || (text && site) ? 256 : pageSize+1;
            while(!signal?.aborted){
                const batch=await readRequest(index.getAllRecords({query,direction:'prev',count}));
                for (const {value} of batch) {
                    if(!matches(value)){continue;}
                    if(entries.length===pageSize){return nextPage();}
                    entries.push(value);
                }
                if(batch.length < count){break;}
                query=IDBKeyRange.bound(lower,batch[batch.length-1].key,false,true);
            }
            return { entries, next:null };
        }
        // Older versions of Chrome only have reverse cursors.
        return new Promise<LookupPage>((resolve, reject) => {
        const request = index.openCursor(range, 'prev');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            if (signal?.aborted) { resolve({ entries: [], next: null }); return; }
            const cursor = request.result;
            if (!cursor) { resolve({ entries, next: null }); return; }

            const entry: LookupEntry = cursor.value;
            if (matches(entry)) {
                if (entries.length === pageSize) { resolve(nextPage()); return; }
                entries.push(entry);
            }
            cursor.continue();
        };
        });
    });
};

export const listLookupSites = (): Promise<string[]> =>
    scIndexedDB.withTransaction([DB_STORE_LOOKUP_HISTORY], 'readonly', transaction => new Promise<string[]>((resolve, reject) => {
        const request = transaction.objectStore(DB_STORE_LOOKUP_HISTORY).index('site').openKeyCursor(null, 'nextunique');
        const sites: string[] = [];
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) { resolve(sites); return; }
            if (typeof cursor.key === 'string' && cursor.key) { sites.push(cursor.key); }
            cursor.continue();
        };
    }));

export const lookupCounts = async (texts: string[], since: number): Promise<Map<string, LookupCounts>> => {
    const byWord = await activityFor(texts, since);
    return new Map(texts.map(text => {
        const { total = 0, recent = 0 } = byWord.get(wordKey(text)) ?? {};
        return [text, { total, recent }];
    }));
};

export const upsertCollectedText = (text: string, translations: Translation[], origin?: OriginInfo) =>
    scIndexedDB.withTransaction([DB_STORE_COLLECTION], 'readwrite', async transaction => {
        const key = text.trim();
        if (!key) { return undefined; }
        const store = transaction.objectStore(DB_STORE_COLLECTION);
        const previous = await findWord(store, key);
        const sources = new Map([...previous?.translations ?? [], ...translations].map(item => [item.source, item]));
        const date = Date.now();
        const pageUrl = parsePage(origin?.pageUrl)?.href;
        const value: StoreCollectionValue = {
            ...previous, text: previous?.text ?? key, date, translations: [...sources.values()],
            ...(pageUrl && origin ? { origin: { pageUrl, pageTitle: origin.pageTitle, sentence: origin.sentence, createdAt: origin.createdAt ?? date } } : {})
        };
        store.put(value);
        markPending(transaction,'word',value.text);
        return { text: value.text, date, added: !previous };
    });

export const undoWord = (text: string, date: number) =>
    scIndexedDB.withTransaction([DB_STORE_COLLECTION], 'readwrite', async transaction => {
        const store = transaction.objectStore(DB_STORE_COLLECTION);
        const word: StoreCollectionValue | undefined = await readRequest(store.get(text));
        if (!word || word.date !== date || word.note !== undefined || word.tags?.length || word.review) { return false; }
        store.delete(text);
        markPending(transaction,'word',text,true);
        return true;
    });

export const saveLookupToCollection = (id: string): Promise<boolean> =>
    scIndexedDB.withTransaction([DB_STORE_LOOKUP_HISTORY, DB_STORE_COLLECTION], 'readwrite', async transaction => {
        const entry: LookupEntry | undefined = await readRequest(transaction.objectStore(DB_STORE_LOOKUP_HISTORY).get(id));
        if (!entry) { return false; }
        const store = transaction.objectStore(DB_STORE_COLLECTION);
        if (await findWord(store, entry.text)) { return true; }
        const value: StoreCollectionValue = {
            text: entry.text, date: Date.now(),
            ...(entry.pageUrl || entry.sentence ? { origin: { pageUrl: entry.pageUrl, pageTitle: entry.pageTitle, createdAt: entry.createdAt, sentence: entry.sentence } } : {}),
            translations: [
                { source: entry.source, translateRequest: { status: 'finished', result: entry.result } }
            ]
        };
        store.add(value);
        markPending(transaction,'word',value.text);
        return true;
    }, { stores: [DB_STORE_COLLECTION] });

export const deleteLookup = async (id: string) => {
    const entry = await scIndexedDB.get(DB_STORE_LOOKUP_HISTORY, id);
    await scIndexedDB.delete(DB_STORE_LOOKUP_HISTORY, id);
    activityChanged(entry?.text);
};
export const clearLookupHistory = async () => {
    await scIndexedDB.clear(DB_STORE_LOOKUP_HISTORY);
    activityChanged();
};
