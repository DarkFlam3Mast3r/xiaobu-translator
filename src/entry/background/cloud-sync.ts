import db, { DB_STORE_COLLECTION as WORDS, DB_STORE_LOOKUP_HISTORY as HISTORY, readRequest } from '../../public/sc-indexed-db';
import { readPrivacy } from '../../public/lookup-policy';
import { defaults, projectSettings, type Scope } from '../../public/cloud/model';
import { authRequest, connect, endpoint, githubLogin, requestRecovery, revoke, type Service, type Session, type CloudApi } from '../../public/cloud/client';
import { enableSync, pendingCount, readMeta, syncRecords, writeMeta } from '../../public/cloud/engine';
import { preferencesPending, syncPreferences } from '../../public/cloud/preferences';
import type { CloudState, Command, SyncProgress } from '../../public/cloud/protocol';

declare const __XB_SERVICE__: Service;
declare const __XB_GITHUB_BRIDGE__: string;
type Profile = {
    service:Service; session:Session; scope:Scope; auto:boolean; enabled:boolean; last?:number; error?:string;
};
const profile = () => readMeta<Profile>('session');
const save = (value?:Profile) => writeMeta('session',value);
const periodic = 'xb-cloud-periodic';
const soon = 'xb-cloud-soon';
const owner = (p:Profile) => p.service.url + ':' + p.session.uid;
const errorCode = (e:unknown) => e instanceof Error && /^(CONFIG|NETWORK|SERVER|LIMIT|LOGIN|GITHUB|GITHUB_CANCELLED|SIGNUP|MAIL_CONFIG|MAIL_FAILED|UNCONFIRMED|EXPIRED|ACCOUNT|SCOPE|SCHEMA|INVALID_DATA|CONFLICT)$/.test(e.message) ? e.message : 'LOCAL';

// Publish invalidations only. The same options-page guard protects snapshots
// during a sync and at rest. A worker restart cannot leave a stale busy flag.
let progress:SyncProgress|undefined;
const notify = () => {void chrome.runtime.sendMessage({type:'XB_CLOUD_CHANGED'}).catch(()=>undefined);};
function setProgress(next?:SyncProgress) {
    progress=next;
    notify();
}
async function pendingChanges(scope:Scope) {
    const [records,settings]=await Promise.all([pendingCount(scope),scope.settings && preferencesPending()]);
    return records+Number(settings);
}

async function state(error?:string,verify=false):Promise<CloudState> {
    const p = await profile();
    const [words,history] = await db.withTransaction([WORDS,HISTORY],'readonly',tx=>Promise.all([
        readRequest(tx.objectStore(WORDS).count()), readRequest(tx.objectStore(HISTORY).count())
    ]));
    const service=p?.service ?? await readMeta<Service>('service') ?? __XB_SERVICE__;
    const customService=!service.url || service.url!==__XB_SERVICE__.url || service.key!==__XB_SERVICE__.key;
    return {
        service, customService, github:!!__XB_GITHUB_BRIDGE__ && !customService,
        email:p?.session.email, enabled:!!p?.enabled, auto:p?.auto??true, scope:p?.scope??defaults,
        pending:p?.enabled?await pendingChanges(p.scope):0, progress, last:p?.last, words,history, error:error??p?.error,verify
    };
}

// A single writer prevents competing refresh-token rotations and out-of-order cursors.
let chain = Promise.resolve();
function serialize<T>(task:()=>Promise<T>) {
    const run = chain.then(task);
    chain = run.then(()=>undefined,()=>undefined);
    return run;
}
let stop = 0;
let changedDuringSync = false;
async function schedule(p?:Profile) {
    await chrome.alarms.clear(soon);
    if (!p?.enabled || !p.auto || p.error==='EXPIRED') {
        await chrome.alarms.clear(periodic);
    } else if (!await chrome.alarms.get(periodic)) {
        await chrome.alarms.create(periodic,{periodInMinutes:5});
    }
}

async function scheduleSoon() {
    if (!await chrome.alarms.get(soon)) {await chrome.alarms.create(soon,{delayInMinutes:0.5});}
}

async function synchronize(p:Profile,generation:number) {
    if (!p.enabled || generation!==stop) {return;}
    setProgress({stage:'starting'});
    changedDuringSync=false;
    try {
        await runSync(p,generation);
        // A local edit can arrive after its batch has already finished. Remote
        // writes also fire onChanged, so only schedule if work really remains.
        if (changedDuringSync && p.auto && !p.error && generation===stop && await pendingChanges(p.scope)) {
            await scheduleSoon();
        }
    } finally {setProgress();}
}

async function runSync(p:Profile,generation:number) {
    const guard = () => {if (generation!==stop) {throw Error('STOP');}};
    try {
        if (await readMeta<string>('owner')!==owner(p)) {throw Error('ACCOUNT');}
        guard();
        if (p.session.expires<=Date.now()+90000) {
            const session = await authRequest(p.service,'refresh',{refresh_token:p.session.refresh});
            if (!session || session.uid!==p.session.uid) {throw Error('EXPIRED');}
            p.session = session;
            await save(p);
        }
        const api = connect(p.service,p.session);
        const guarded:CloudApi = {
            pull:async (kind,after)=>{guard(); const rows=await api.pull(kind,after); guard(); return rows;},
            apply:async changes=>{guard(); const rows=await api.apply(changes); guard(); return rows;}
        };
        const policy = await readPrivacy();
        if (p.scope.word || p.scope.history) {
            await syncRecords(guarded,p.session.uid,p.scope,policy.lookupExcludedSites,setProgress);
        }
        if (p.scope.settings) {
            guard();
            setProgress({stage:'settings'});
            await syncPreferences(guarded,p.session.uid);
        }
        guard();
        p.last = Date.now();
        delete p.error;
    } catch (e) {
        if (generation!==stop) {return;}
        p.error = errorCode(e);
        if (p.error==='EXPIRED') {p.enabled=false; await schedule();}
    }
    await save(p);
}

async function handle(command:Command,generation:number):Promise<CloudState> {
    const p = await profile();
    switch(command.action) {
        case 'recover': {
            if (p) {return state();}
            const email=command.email.trim();
            if (!email) {throw Error('MAIL_FAILED');}
            await requestRecovery(endpoint(command.service),email);
            break;
        }
        case 'github':
        case 'login':
        case 'signup': {
            if (p) {return state();}
            const service=endpoint(command.action==='github'?__XB_SERVICE__:command.service);
            let session:Session|undefined;
            if (command.action==='github') {
                session=await githubLogin(service,__XB_GITHUB_BRIDGE__);
            } else {
                const email=command.email.trim();
                if (!email || !command.password) {throw Error('LOGIN');}
                session=await authRequest(service,command.action,{email,password:command.password});
            }
            if (!session) {return state(undefined,true);}
            const next:Profile = {service,session,scope:defaults,auto:true,enabled:false};
            const bound = await readMeta<string>('owner');
            if (bound && bound!==owner(next)) {
                await revoke(service,session).catch(()=>undefined);
                throw Error('ACCOUNT');
            }
            await writeMeta('service',service);
            await save(next);
            break;
        }
        case 'enable': {
            if (generation!==stop) {return state();}
            if (!p) {throw Error('LOGIN');}
            const scope = {...defaults};
            for (const key of Object.keys(scope) as (keyof Scope)[]) {scope[key]=command.scope?.[key]===true;}
            if (!scope.word && !scope.history && !scope.settings) {throw Error('SCOPE');}
            if (!scope.word && !scope.history) {scope.pages=scope.sentences=false;}
            await enableSync(owner(p),scope);
            p.scope=scope;
            p.auto=command.auto===true;
            p.enabled=true;
            delete p.error;
            await save(p);
            await schedule(p);
            await synchronize(p,generation);
            break;
        }
        case 'pause':
            if (p?.enabled) {
                p.enabled=false;
                delete p.error;
                await save(p);
            }
            await schedule();
            break;
        case 'logout':
            await save();
            await schedule();
            if (p) {await revoke(p.service,p.session).catch(()=>undefined);}
            break;
        case 'sync':
            if (p) {await synchronize(p,generation);}
            break;
    }
    return state();
}

chrome.runtime.onMessage.addListener((message,sender,reply) => {
    if (message?.type!=='XB_CLOUD' || sender.id!==chrome.runtime.id || sender.tab?.incognito ||
        sender.url?.split(/[?#]/)[0]!==chrome.runtime.getURL('options.html')) {return;}
    // Reads must not wait behind the network requests they are reporting on.
    if (message.action==='state') {
        void state().then(reply,()=>reply({error:'LOCAL'}));
        return true;
    }
    // Revoke permissions immediately, including tasks that have not reached
    // the front of the queue yet. Only a request already sent can finish.
    if (['pause','logout','enable'].includes(message.action)) {stop++;}
    const generation=stop;
    void serialize(()=>handle(message,generation)).catch(e=>state(errorCode(e))).then(result=>{
        if (['pause','logout','login','signup','github'].includes(message.action) && !result.error && !result.verify) {notify();}
        reply(result);
    },()=>reply({error:'LOCAL'}));
    return true;
});

const automatic = (startup=false,generation=stop) => serialize(async()=>{
    const p=await profile();
    if (startup) {await schedule(p);}
    if (p?.enabled && p.auto) {await synchronize(p,generation);}
}).catch(()=>undefined);
chrome.runtime.onStartup.addListener(()=>{void automatic(true);});
chrome.runtime.onInstalled.addListener(()=>{void serialize(async()=>schedule(await profile())).catch(()=>undefined);});
chrome.alarms.onAlarm.addListener(alarm=>{
    if (alarm.name===periodic || alarm.name===soon) {void automatic();}
});
chrome.storage.onChanged.addListener((changes,area)=>{
    if (area!=='local') {return;}
    const privacy = 'lookupExcludedSites' in changes;
    if (privacy) {stop++;}
    const word = 'xb:collection' in changes;
    const history = 'xb:lookup-history' in changes;
    const settings = Object.keys(projectSettings(changes)).length>0;
    if (!privacy && !word && !history && !settings) {return;}
    if (!privacy && progress) {changedDuringSync=true;return;}
    void serialize(async()=>{
        const p=await profile();
        if (!p) {return;}
        notify();
        if (!p.enabled || !p.auto || !(privacy || word&&p.scope.word || history&&p.scope.history || settings&&p.scope.settings)) {return;}
        await scheduleSoon();
    }).catch(()=>undefined);
});
