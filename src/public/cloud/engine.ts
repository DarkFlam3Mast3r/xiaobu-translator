import db, { CLOUD, OUTBOX, DB_STORE_COLLECTION as WORDS, DB_STORE_LOOKUP_HISTORY as HISTORY,
    readRequest as get, type Pending, type StoreCollectionValue as Word } from '../sc-indexed-db';
import { activityChanged, combineDuplicateWords, findWord, wordKey } from '../vocabulary';
import { mayRecord } from '../lookup-policy';
import type { LookupEntry } from '../lookup-history';
import { localHistory, localWord, mergeWord, projectHistory, projectWord, remoteKey, same,
    type Card, type Change, type Event, type Payload, type Row, type Scope } from './model';
import type { CloudApi } from './client';
import type { RecordProgress } from './protocol';

type DataKind = Pending['kind'];
type Snapshot = {revision:number;key:string;payload?:Card|null};
const stores={word:WORDS,history:HISTORY} as const;
const range=(kind:DataKind)=>IDBKeyRange.bound([kind],[kind,[]]);
const snapshotKey=(kind:DataKind,id:string)=>kind+':'+id;

// Keep excluded changes out of the active queue. Revisit only when the user
// changes the local site filter. No excluded text or URL goes to the server.
const deferredKey=(kind:DataKind,id:string)=>'excluded:'+snapshotKey(kind,id);
async function updateExclusions(excluded:string[]) {
    const digest=await remoteKey('settings',JSON.stringify([...excluded].sort()));
    const old=await readMeta<string>('filter');
    if (old===digest) {return;}
    await db.withTransaction([CLOUD,OUTBOX],'readwrite',async tx=>{
        const meta=tx.objectStore(CLOUD),q=tx.objectStore(OUTBOX);
        meta.put(digest,'filter');
        if (!old) {return;}
        meta.put(0,'cursor:word');
        meta.put(0,'cursor:history');
        const range=IDBKeyRange.bound('excluded:','excluded;');
        for (const pending of await get(meta.getAll(range)) as Pending[]) {
            if (pending && !await get(q.getKey([pending.kind,pending.key]))) {q.put(pending);}
        }
        meta.delete(range);
    });
}

export const readMeta = <T,>(key:string):Promise<T|undefined> =>
    db.withTransaction([CLOUD],'readonly',tx=>get(tx.objectStore(CLOUD).get(key)));
export const writeMeta = (key:string,value:unknown) =>
    db.withTransaction([CLOUD],'readwrite',tx=>{
        const store=tx.objectStore(CLOUD);
        if(value===undefined){store.delete(key);}else{store.put(value,key);}
    });

export const pendingCount = (scope:Scope) =>
    db.withTransaction([OUTBOX],'readonly',async tx=>{
        const q=tx.objectStore(OUTBOX);
        if (scope.word && scope.history) {return get(q.count());}
        return (scope.word?await get(q.count(range('word'))):0)+(scope.history?await get(q.count(range('history'))):0);
    });

// A Chrome profile holds one set of local study data. Never silently import
// another account into it, including after logout or after a restart.
export async function enableSync(owner:string,scope:Scope) {
    const notify:{stores:(typeof WORDS)[]}={stores:[]};
    await db.withTransaction([CLOUD,OUTBOX,WORDS,HISTORY],'readwrite',async tx=>{
        const meta=tx.objectStore(CLOUD);
        const bound=await get(meta.get('owner'));
        if (bound && bound!==owner) {throw Error('ACCOUNT');}
        const old:Scope|undefined=await get(meta.get('scope'));
        meta.put(owner,'owner');
        for (const kind of ['word','history'] as const) {
            if (!scope[kind] || (old?.[kind] && old.pages===scope.pages && old.sentences===scope.sentences)) {continue;}
            meta.put(0,'cursor:'+kind);
            const q=tx.objectStore(OUTBOX);
            const store=tx.objectStore(stores[kind]);
            const seen=new Map<string,string>();
            for (const value of await get(store.getAllKeys())) {
                const key=String(value);
                if (kind==='word') {
                    const normalized=wordKey(key);
                    const existing=seen.get(normalized);
                    if (existing) {
                        const a:Word=await get(store.get(existing));
                        const b:Word=await get(store.get(key));
                        store.put(combineDuplicateWords(a,b));
                        store.delete(key);
                        q.delete([kind,key]);
                        if (!notify.stores.length) {notify.stores.push(WORDS);}
                        continue;
                    }
                    seen.set(normalized,key);
                }
                q.put({kind,key,stamp:crypto.randomUUID(),deleted:false});
            }
        }
        meta.put(scope,'scope');
    },notify);
}

const readLocal = (store:IDBObjectStore,kind:DataKind,key:string):Promise<Word|LookupEntry|undefined> =>
    kind==='word'?findWord(store,key):get(store.get(key));
const upload = (kind:DataKind,value:Word|LookupEntry,scope:Scope):Card|Event =>
    kind==='word'?projectWord(value as Word,scope):projectHistory(value as LookupEntry,scope);
const allowed = (item:Word|LookupEntry,excluded:string[]) =>
    mayRecord({lookupExcludedSites:excluded}, 'id' in item ? item.pageUrl : item.origin?.pageUrl);
const dataKey = (value:Word|LookupEntry|Card|Event) => 'id' in value ? value.id : value.text;

async function prepare(kind:DataKind,scope:Scope,excluded:string[]) {
    const pending:Pending[]=await db.withTransaction([OUTBOX],'readonly',tx=>get(tx.objectStore(OUTBOX).getAll(range(kind),64)));
    let cleared=0;
    const hashes=await Promise.all(pending.map(p=>remoteKey(kind,p.key)));
    const batch = new Map<string,{change:Change;pending:Pending}>();
    await db.withTransaction([CLOUD,OUTBOX,stores[kind]],'readwrite',async tx=>{
        const queue=tx.objectStore(OUTBOX);
        const meta=tx.objectStore(CLOUD);
        const store=tx.objectStore(stores[kind]);
        let bytes=0;
        for (const [index,p] of pending.entries()) {
            const item_id=hashes[index];
            const key=[kind,p.key];
            if ((await get(queue.get(key)))?.stamp!==p.stamp) {continue;}
            const base:Snapshot|undefined=await get(meta.get(snapshotKey(kind,item_id)));
            const current=await readLocal(store,kind,p.key);
            const deferred=deferredKey(kind,item_id);
            if (current && !allowed(current,excluded) || await get(meta.getKey(deferred))) {
                meta.put(p,deferred);
                queue.delete(key);
                cleared++;
                continue;
            }
            // A deleted word may have been collected again under another spelling.
            if (current && dataKey(current)!==p.key) {
                queue.delete(key);
                if (!await get(queue.get([kind,dataKey(current)]))) {
                    queue.put({...p,key:dataKey(current),deleted:false});
                } else {cleared++;}
                continue;
            }
            if (!current && !base) {queue.delete(key);cleared++;continue;}
            const payload=current?upload(kind,current,scope):null;
            if (same(base?.payload,payload)) {queue.delete(key);cleared++;continue;}
            const change={kind,item_id,base:base?.revision??0,payload};
            const size=new TextEncoder().encode(JSON.stringify(change)).byteLength;
            if (bytes && bytes+size>800000) {break;}
            bytes+=size;
            // An unacknowledged first write might already have reached Postgres.
            // A later delete must still propagate if the acknowledgement was lost.
            if (!base) {meta.put({key:p.key,revision:0},snapshotKey(kind,item_id));}
            batch.set(item_id,{change,pending:p});
        }
    },{stores:[]});
    return {batch,scanned:pending.length,cleared};
}

export function checkRow(row:Row,uid:string,kind:Row['kind']) {
    if (!row || row.user_id!==uid || row.kind!==kind || !Number.isSafeInteger(row.revision) || row.revision<=0 ||
        !/^[0-9a-f]{64}$/.test(row.item_id) || (row.payload!==null && typeof row.payload!=='object')) {throw Error('INVALID_DATA');}
}

function sanitize(kind:DataKind,payload:Payload|null,scope:Scope) {
    if (!payload) {return null;}
    if (kind==='word') {
        const v=payload as Card;
        return projectWord({...v,origin:{...v.page,createdAt:v.page?.createdAt??v.date,sentence:v.sentence}},scope);
    }
    const v=payload as Event;
    return projectHistory({...v,pageTitle:v.page?.pageTitle,pageUrl:v.page?.pageUrl,site:''},scope);
}

// Network I/O and hashing stay outside transactions. Re-read each local row at
// commit time so an edit made while the request was in flight cannot be lost.
async function accept(kind:DataKind,rows:Row[],uid:string,scope:Scope,excluded:string[],
    sent?:Map<string,{change:Change;pending:Pending}>) {
    if (!Array.isArray(rows) || new Set(rows.map(row=>row.item_id)).size!==rows.length || (sent && (sent.size!==rows.length || rows.some(row=>!sent.has(row.item_id))))) {
        throw Error('INVALID_DATA');
    }
    const clean=await Promise.all(rows.map(async row=>{
        checkRow(row,uid,kind);
        // Check the source before the scope projection removes it. A device
        // accepting sentences alone must still honor its excluded websites.
        const url=(row.payload as Card|Event|null)?.page?.pageUrl;
        const blocked=!!url && !mayRecord({lookupExcludedSites:excluded},url);
        const data=sanitize(kind,row.payload,scope);
        if (data && await remoteKey(kind,dataKey(data))!==row.item_id) {throw Error('INVALID_DATA');}
        return {row,data,blocked};
    }));
    let cleared=0;
    const notifications:{stores:(typeof WORDS|typeof HISTORY)[]}={stores:[]};
    await db.withTransaction([CLOUD,OUTBOX,stores[kind]],'readwrite',async tx=>{
        const meta=tx.objectStore(CLOUD),q=tx.objectStore(OUTBOX),store=tx.objectStore(stores[kind]);
        for (const {row,data,blocked} of clean) {
            const sk=snapshotKey(kind,row.item_id);
            const base:Snapshot|undefined=await get(meta.get(sk));
            const request=sent?.get(row.item_id);
            if (base && base.revision>row.revision) {continue;}
            const lookup=base?.key ?? request?.pending.key ?? (data && dataKey(data));
            // A tombstone received before this device has a mapping will also be
            // returned on a stale first push using the same opaque ID.
            if (!lookup) {continue;}
            const current=await readLocal(store,kind,lookup);
            const key=current?dataKey(current):lookup;
            const pending:Pending|undefined=await get(q.get([kind,key]));
            const deferred=deferredKey(kind,row.item_id);
            if (blocked || (current && !allowed(current,excluded))) {
                if (pending) {meta.put(pending,deferred);q.delete([kind,key]);cleared++;}
                else if (!await get(meta.getKey(deferred))) {meta.put(null,deferred);}
                continue;
            }
            const waiting=await get(meta.get(deferred));
            if (waiting!==undefined) {
                meta.delete(deferred);
                if (waiting && !pending) {q.put(waiting);}
            }
            const ownAck=!!request && same(request.change.payload,data);
            const changed=ownAck && pending && request.pending.stamp!==pending.stamp;
            const previous=base?.payload;
            const local=current?upload(kind,current,scope):null;
            let next:Card|Event|null;
            if (changed) {next=local;}
            else if (pending?.deleted && !local && (base || request)) {next=null;}
            else if (ownAck) {next=data;}
            else if (base && base.revision===row.revision && pending) {
                // A wider scope can make additional fields visible at the same revision.
                next=local;
                if (local && data) {
                    next={...local};
                    if (data.page && !local.page) {next.page=data.page;}
                    if (data.sentence && !local.sentence) {next.sentence=data.sentence;}
                }
            }
            else if (kind==='word') {next=mergeWord(previous as Card|undefined,local as Card|null,data as Card|null);}
            else {
                next=data ? {...data} : null;
                if (next && local?.page) {next.page=local.page;}
                if (next && local?.sentence) {next.sentence=local.sentence;}
            }
            if (!same(local,next)) {
                if (!next) {store.delete(key);}
                else if (kind==='word') {store.put(localWord(next as Card,current as Word|undefined));}
                else {store.put(localHistory(next as Event,current as LookupEntry|undefined));}
                if (!notifications.stores.length) {notifications.stores.push(stores[kind]);}
            }
            // History is immutable. Never keep a second copy of a query, page
            // or sentence after the user clears the visible history offline.
            meta.put({key,revision:row.revision,payload:kind==='history' && data ? undefined : data},sk);
            if (same(data,next)) {
                q.delete([kind,key]);
                if (pending) {cleared++;}
            }
            else {q.put({kind,key,deleted:!next,stamp:crypto.randomUUID()});}
        }
        if (!sent && rows.length) {meta.put(rows[rows.length-1].revision,'cursor:'+kind);}
    },notifications);
    if (kind==='history' && notifications.stores.length) {activityChanged();}
    return cleared;
}

export async function syncRecords(api:CloudApi,uid:string,scope:Scope,excluded:string[],
    onProgress?:(progress:RecordProgress)=>void) {
    await updateExclusions(excluded);
    // Count committed removals, not requests. New local edits can grow the
    // denominator while a batch is in flight. Remote pages have no known total.
    let done=0, total=-1;
    const report=async (cleared:number)=>{
        if (!onProgress) {return;}
        done+=cleared;
        const next=done+await pendingCount(scope);
        if (cleared || next!==total) {
            total=next;
            onProgress({stage:'records',done,total});
        }
    };
    await report(0);
    for (const kind of ['word','history'] as const) {
        if (!scope[kind]) {continue;}
        let cursor=await readMeta<number>('cursor:'+kind)??0;
        for (;;) {
            const rows=await api.pull(kind,cursor);
            if (!rows.length) {break;}
            await report(await accept(kind,rows,uid,scope,excluded));
            if (rows.length<100) {break;}
            const next=rows[rows.length-1].revision;
            if (next<=cursor) {throw Error('INVALID_DATA');}
            cursor=next;
        }
        let lastBatch='';
        let repeated=0;
        for (;;) {
            const {batch,scanned,cleared}=await prepare(kind,scope,excluded);
            if (!scanned) {break;}
            if (cleared) {await report(cleared);}
            if (!batch.size) {continue;}
            const signature=[...batch.keys()].join();
            repeated=signature===lastBatch ? repeated+1 : 0;
            if (repeated>=4) {throw Error('CONFLICT');}
            lastBatch=signature;
            const rows=await api.apply([...batch.values()].map(x=>x.change));
            await report(await accept(kind,rows,uid,scope,excluded,batch));
        }
    }
}
