import { cleanReview } from '../study';
import { cleanAddress } from '../lookup-policy';
import { wordKey } from '../vocabulary';
import { transferable } from '../portable-settings';
import type { StoreCollectionValue as Word } from '../sc-indexed-db';
import type { LookupEntry } from '../lookup-history';
import type { TranslateResult, Translation } from '../../types';

export const kinds = ['word', 'history', 'settings'] as const;
export type Kind = typeof kinds[number];
export type Scope = Record<Kind | 'pages' | 'sentences',boolean>;
export const defaults: Scope = {word:true,history:true,settings:true,pages:false,sentences:false};
export type Settings = Record<string,unknown>;
type Page = {pageUrl:string;pageTitle?:string;createdAt:number};
type Context = {page?:Page;sentence?:string};
export type Card = Omit<Word,'origin'> & Context;
export type Event = Omit<LookupEntry,'epoch'|'site'|'pageUrl'|'pageTitle'> & Context;
export type Payload = Card | Event | Settings;
export type Row = {kind:Kind;item_id:string;user_id:string;revision:number;payload:Payload|null};
export type Change = Pick<Row,'kind'|'item_id'|'payload'> & {base:number};

export async function remoteKey(kind: Kind, key:string) {
    const bytes = new TextEncoder().encode(kind + ':' + (kind==='word' ? wordKey(key) : key));
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), b=>b.toString(16).padStart(2,'0')).join('');
}

const strings = (value?:string[]) => Array.isArray(value) ? value.filter(item=>typeof item==='string') : [];
const clean = <T,>(value:T):T => JSON.parse(JSON.stringify(value));
const context = (origin:Word['origin'], scope:Scope):Context => {
    if (!origin) { return {}; }
    const url = scope.pages && cleanAddress(origin.pageUrl,true);
    return {
        page:url ? {pageUrl:url,pageTitle:typeof origin.pageTitle==='string'?origin.pageTitle:undefined,createdAt:origin.createdAt}:undefined,
        sentence:scope.sentences && typeof origin.sentence==='string' ? origin.sentence : undefined
    };
};
const result = (v: TranslateResult, brief=false):TranslateResult => {
    if (![v.from,v.to,v.text].every(x=>typeof x==='string') || !Array.isArray(v.result)) {throw Error('INVALID_DATA');}
    return {text:v.text,from:v.from,to:v.to,result:strings(v.result),
        phonetic:typeof v.phonetic==='string'?v.phonetic:undefined,
        ...(!brief && {dict:v.dict && strings(v.dict),related:v.related && strings(v.related),example:v.example && strings(v.example)})};
};
export function projectWord(word:Word, scope:Scope):Card {
    const {text,date,review} = word;
    if (!text || typeof text!=='string'|| !Number.isSafeInteger(date) || !Array.isArray(word.translations)) {throw Error('INVALID_DATA');}
    const translations:Translation[] = [];
    for (const {source,translateRequest:req} of word.translations) {
        if (typeof source==='string' && req?.status==='finished') {
            translations.push({source,translateRequest:{status:'finished',result:result(req.result)}});
        }
    }
    return clean({text,date,translations,tags:[...new Set(strings(word.tags))].sort(),
        note:typeof word.note==='string'?word.note:undefined,
        review:cleanReview(review),
        ...context(word.origin,scope)});
}
export function projectHistory(v:LookupEntry, scope:Scope):Event {
    const {id,text,source,createdAt} = v;
    if (!id || !text || ![id,text,source].every(x=>typeof x==='string') || !Number.isSafeInteger(createdAt)) {throw Error('INVALID_DATA');}
    return clean({id,text,source,createdAt,context:v.context==='popup'||v.context==='window'?v.context:'page',
        result:result(v.result,true),...context(v,scope)});
}
// Custom CSS and URL-bearing fields may contain personal references.
export const cloudSettingKeys = transferable.filter(key =>
    !['customizeStyleText','styleVarsList','styleVarsIndex','contextMenus'].includes(key));
export function projectSettings(input: Settings):Settings {
    return Object.fromEntries(cloudSettingKeys.filter(key=>Object.hasOwn(input,key)).map(key=>[key,input[key]]));
}
// Uploading a shortened address must not discard a private bookmark on this device.
function localAddress(page?:Page,old?:string,createdAt?:number) {
    if (!page) {return old;}
    return old && page.createdAt===createdAt && cleanAddress(old,true)===page.pageUrl ? old : page.pageUrl;
}
export function localWord(card:Card, old?:Word):Word {
    const {page,sentence,...data} = card;
    const origin = page || sentence || old?.origin ? {
        ...(page ?? old?.origin),pageUrl:localAddress(page,old?.origin?.pageUrl,old?.origin?.createdAt),
        createdAt:page?.createdAt ?? old?.origin?.createdAt ?? card.date,
        sentence:sentence ?? old?.origin?.sentence
    } : undefined;
    return clean({...data,text:old?.text ?? data.text,origin});
}
export function localHistory(item:Event, old?:LookupEntry):LookupEntry {
    const {page,sentence,...data} = item;
    const pageUrl = localAddress(page,old?.pageUrl,old?.createdAt);
    return clean({...data,result:old?.result ?? data.result,site:pageUrl?new URL(pageUrl).hostname:'',
        pageUrl,pageTitle:page?.pageTitle ?? old?.pageTitle,sentence:sentence ?? old?.sentence});
}

// Postgres jsonb can reorder keys. Array order is meaningful for translations.
export const same = (a:unknown,b:unknown):boolean => {
    if (a===b) {return true;}
    if (!a || !b || typeof a!=='object' || typeof b!=='object' || Array.isArray(a)!==Array.isArray(b)) {return false;}
    return Object.keys(a).length===Object.keys(b).length && Object.keys(a).every(k=>Object.hasOwn(b,k) &&
        same((a as Settings)[k], (b as Settings)[k]));
};

export function mergeSettings(base:Settings|undefined,local:Settings,cloud:Settings) {
    const next:Settings={...local};
    for (const [key,value] of Object.entries(projectSettings(cloud))) {
        if (!base || same(local[key],base[key]) || !same(value,base[key])) {next[key]=value;}
    }
    return next;
}
export function mergeWord(base:Card|null|undefined, local:Card|null, cloud:Card|null):Card|null {
    if (!cloud || (!local && base)) {return null;}
    // A pre-6.4 client may upload only the legacy fields after editing a note.
    // Retain the richer grade only if both versions still refer to the same answer.
    const r=local?.review, c=cloud.review;
    if (r?.grade && c && !c.grade && r.at===c.at && r.due===c.due && r.known===c.known && r.streak===c.streak) {
        cloud={...cloud,review:r};
    }
    if (!local || same(base,local)) {return cloud;}
    if (same(local,cloud) || same(base,cloud)) {return local;}
    const [older,newer] = local.date>cloud.date ? [cloud,local] : [local,cloud];
    const bySource = new Map([...older.translations,...newer.translations].map(t=>[t.source,t]));
    const tags = new Set([...(local.tags ?? []),...(cloud.tags ?? [])]);
    for (const t of base?.tags ?? []) {
        if (!local.tags?.includes(t) || !cloud.tags?.includes(t)) {tags.delete(t);}
    }
    let note = local.note;
    if (note===base?.note) {note=cloud.note;}
    else if (cloud.note!==base?.note && cloud.note!==note) {
        const notes = [cloud.note,note].filter((v):v is string=>!!v);
        note = [...new Set(notes.flatMap(n=>n.split('\n\n——\n\n')))].join('\n\n——\n\n') || undefined;
    }
    return clean({...newer,translations:[...bySource.values()],tags:[...tags].sort(),note,
        review:(local.review?.at ?? 0)>(cloud.review?.at ?? 0)?local.review:cloud.review,
        page:newer.page ?? older.page,sentence:newer.sentence ?? older.sentence});
}
