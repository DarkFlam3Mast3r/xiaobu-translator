import type { ReviewState } from './study';
import type { TranslateRequest } from '../types';
import type { LookupEntry } from './lookup-history';
import type { WebpageTranslateResult } from './web-page-translate';

const DB_NAME = 'ScTranslator';
const DB_VERSION = 5;
export const CLOUD = 'xb-cloud';
export const OUTBOX = 'xb-outbox';
export type Pending = {kind:'word'|'history';key:string;deleted:boolean;stamp:string};

// The edit and its pending marker commit together, even if Chrome suspends the worker.
export function markPending(tx:IDBTransaction,kind:Pending['kind'],key:string,deleted=false) {
    if (!tx.objectStoreNames.contains(OUTBOX)) {return;}
    const owner=tx.objectStore(CLOUD).get('owner');
    owner.onsuccess=()=>{
        if (!owner.result) {return;}
        tx.objectStore(OUTBOX).put({kind,key,deleted,stamp:crypto.randomUUID()});
    };
}

export const DB_STORE_COLLECTION = 'collection';

export type StoreCollectionValue = {
    text: string;
    date: number;
    translations: {
        translateRequest: TranslateRequest;
        source: string;
    }[];
    note?: string;
    origin?: { pageUrl?: string; pageTitle?: string; sentence?: string; createdAt: number };
    review?: ReviewState;
    tags?: string[];
};

export const DB_STORE_PAGE_TRANSLATION_CACHE = 'page-translation-cache';

export type StorePageTranslationCacheValue = {
    query: string;
    key: string;
    date: number;
    translation: WebpageTranslateResult;
};

export const DB_STORE_PAGE_TRANSLATION_RULE = 'page-translation-rule';

export type StorePageTranslationRuleValue = {
    id: number;
    patterns: string;
    include?: string;
    exclude?: string;
};

export const DB_STORE_LOOKUP_HISTORY = 'lookup-history';

type StoreName = typeof CLOUD | typeof OUTBOX | typeof DB_STORE_COLLECTION | typeof DB_STORE_PAGE_TRANSLATION_CACHE | typeof DB_STORE_PAGE_TRANSLATION_RULE | typeof DB_STORE_LOOKUP_HISTORY;
type StoreValue<T> = 
    T extends typeof DB_STORE_COLLECTION ? StoreCollectionValue :
    T extends typeof DB_STORE_PAGE_TRANSLATION_CACHE ? StorePageTranslationCacheValue :
    T extends typeof DB_STORE_PAGE_TRANSLATION_RULE ? StorePageTranslationRuleValue :
    T extends typeof DB_STORE_LOOKUP_HISTORY ? LookupEntry :
    never;
type StoreAddValue<T> = 
    T extends typeof DB_STORE_COLLECTION ? StoreCollectionValue :
    T extends typeof DB_STORE_PAGE_TRANSLATION_CACHE ? StorePageTranslationCacheValue :
    T extends typeof DB_STORE_PAGE_TRANSLATION_RULE ? Omit<StorePageTranslationRuleValue, 'id'> :
    T extends typeof DB_STORE_LOOKUP_HISTORY ? LookupEntry :
    never;

export const readRequest = <T,>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
});

const scIndexedDB = (() => {
    let opening: Promise<IDBDatabase> | undefined;

    const getInstance = (): Promise<IDBDatabase> => {
        if (opening) { return opening; }

        const request = indexedDB.open(DB_NAME, DB_VERSION);

        opening = new Promise((resolve, reject) => {
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => {
                    db.close();
                    opening = undefined;
                };
                db.onclose = () => { opening = undefined; };
                resolve(db);
            };
            request.onerror = () => {
                opening = undefined;
                reject(request.error);
            };
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(CLOUD)) {db.createObjectStore(CLOUD);}
                if (!db.objectStoreNames.contains(OUTBOX)) {db.createObjectStore(OUTBOX,{keyPath:['kind','key']});}
                if (!request.result.objectStoreNames.contains(DB_STORE_COLLECTION)) {
                    request.result.createObjectStore(DB_STORE_COLLECTION, { keyPath: 'text' });
                }

                if (!request.result.objectStoreNames.contains(DB_STORE_PAGE_TRANSLATION_CACHE)) {
                    const pageTranslationCacheStore = request.result.createObjectStore(DB_STORE_PAGE_TRANSLATION_CACHE, { keyPath: 'query' });
                    pageTranslationCacheStore.createIndex('date', 'date');
                    pageTranslationCacheStore.createIndex('key', 'key');
                }

                if (!request.result.objectStoreNames.contains(DB_STORE_PAGE_TRANSLATION_RULE)) {
                    request.result.createObjectStore(DB_STORE_PAGE_TRANSLATION_RULE, { keyPath: 'id', autoIncrement: true });
                }

                if (!request.result.objectStoreNames.contains(DB_STORE_LOOKUP_HISTORY)) {
                    const history = request.result.createObjectStore(DB_STORE_LOOKUP_HISTORY, { keyPath: 'id' });
                    history.createIndex('time', ['createdAt', 'id']);
                    history.createIndex('site-time', ['site', 'createdAt', 'id']);
                    history.createIndex('text-time', ['text', 'createdAt', 'id']);
                    history.createIndex('site', 'site');
                }
            };
        });

        return opening;
    };

    const withTransaction = async <T,>(
        storeNames: StoreName[], mode: IDBTransactionMode, operate: (transaction: IDBTransaction) => T | Promise<T>,
        notify: { stores?: StoreName[]; metadataOnly?: boolean; stamp?: string } = {}
    ): Promise<T> => {
        const instance = await getInstance();
        const tracked = mode === 'readwrite' && !storeNames.includes(CLOUD) &&
            (storeNames.includes(DB_STORE_COLLECTION) || storeNames.includes(DB_STORE_LOOKUP_HISTORY));
        const transaction = instance.transaction(tracked ? [...storeNames,CLOUD,OUTBOX] : storeNames, mode);

        const done = new Promise<void>((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
        });

        try {
            const [value] = await Promise.all([operate(transaction), done]);
            if (mode === 'readwrite' && typeof chrome !== 'undefined' && chrome.storage?.local) {
                // Opaque invalidation stamps avoid sending words or page URLs to content scripts.
                const keys: string[] = (notify.stores ?? storeNames).filter(key =>
                    key === DB_STORE_COLLECTION || key === DB_STORE_LOOKUP_HISTORY);
                if (!notify.metadataOnly && keys.includes(DB_STORE_COLLECTION)) { keys.push('word-list'); }
                if (keys.length) {
                    void chrome.storage.local.set(Object.fromEntries(keys.map(key => ['xb:' + key, notify.stamp ?? crypto.randomUUID()])))
                        .catch(() => undefined);
                }
            }
            return value;
        }
        catch (error) {
            try { transaction.abort(); } catch { /* The transaction may have already ended. */ }
            await done.catch(() => undefined);
            throw error;
        }
    };

    const withStore = <T,>(storeName: StoreName, mode: IDBTransactionMode, operate: (store: IDBObjectStore) => T | Promise<T>) =>
        withTransaction([storeName], mode, transaction => operate(transaction.objectStore(storeName)));

    return {
        withTransaction,
        get: <T extends StoreName>(storeName: T, query: IDBValidKey | IDBKeyRange): Promise<undefined | StoreValue<T>> =>
            withStore(storeName, 'readonly', store => readRequest(store.get(query))),
        getAllByQueries: <T extends StoreName>(storeName: T, queries: (IDBValidKey | IDBKeyRange)[]): Promise<(undefined | StoreValue<T>)[]> =>
            withStore(storeName, 'readonly', store => Promise.all(queries.map(query => readRequest(store.get(query))))),
        getAll: <T extends StoreName>(storeName: T): Promise<StoreValue<T>[]> =>
            withStore(storeName, 'readonly', store => readRequest(store.getAll())),
        getAllKeys: <T extends StoreName>(storeName: T): Promise<IDBValidKey[]> =>
            withStore(storeName, 'readonly', store => readRequest(store.getAllKeys())),
        add: <T extends StoreName>(storeName: T, value: StoreAddValue<T>, key?: IDBValidKey): Promise<void> =>
            withStore(storeName, 'readwrite', store => { store.put(value, key); }),
        addAll: <T extends StoreName>(storeName: T, values: StoreAddValue<T>[]): Promise<void> =>
            withStore(storeName, 'readwrite', store => { values.forEach(value => store.put(value)); }),
        delete: <T extends StoreName>(storeName: T, query: IDBValidKey | IDBKeyRange | (IDBValidKey | IDBKeyRange)[]): Promise<void> =>
            withStore(storeName, 'readwrite', store => {
                const keys = Array.isArray(query) ? query : [query];
                keys.forEach(key => {
                    if (storeName===DB_STORE_COLLECTION || storeName===DB_STORE_LOOKUP_HISTORY) {
                        markPending(store.transaction,storeName===DB_STORE_COLLECTION?'word':'history',String(key),true);
                    }
                    store.delete(key);
                });
            }),
        clear: <T extends StoreName>(storeName: T): Promise<void> =>
            withStore(storeName, 'readwrite', async store => {
                if (storeName===DB_STORE_COLLECTION || storeName===DB_STORE_LOOKUP_HISTORY) {
                    const tx=store.transaction;
                    if (await readRequest(tx.objectStore(CLOUD).get('owner'))) {
                        const kind=storeName===DB_STORE_COLLECTION?'word':'history';
                        for (const key of await readRequest(store.getAllKeys())) {
                            tx.objectStore(OUTBOX).put({kind,key,deleted:true,stamp:crypto.randomUUID()});
                        }
                    }
                }
                store.clear();
            })
    }
})();

export default scIndexedDB;
