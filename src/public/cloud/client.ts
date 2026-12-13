import type { Change, Kind, Row } from './model';

export type Service = {url:string;key:string};
export type Session = {uid:string;email:string;access:string;refresh:string;expires:number};
export type CloudApi = {
    pull(kind:Kind, after:number):Promise<Row[]>;
    apply(changes:Change[]):Promise<Row[]>;
};

export const endpoint = (input:Service):Service => {
    const url=input.url.trim().replace(/\/$/,'');
    const key=input.key.trim();
    if (!/^https:\/\/[a-z0-9]{12,36}\.supabase\.co$/.test(url) ||
        !/^sb_publishable_[A-Za-z0-9_-]{16,200}$/.test(key)) {throw Error('CONFIG');}
    return {url,key};
};

async function request(service:Service, route:string, body?:unknown, token?:string) {
    const {url,key}=endpoint(service);
    let res:Response;
    try {
        res=await fetch(url+route,{
            method:body===undefined?'GET':'POST',
            credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
            signal:AbortSignal.timeout(18000),
            headers:{apikey:key,'Content-Type':'application/json',...(token && {Authorization:'Bearer '+token})},
            body:body===undefined?undefined:JSON.stringify(body)
        });
    } catch {throw Error('NETWORK');}
    if (res.status===429) {throw Error('LIMIT');}
    if (!res.ok) {
        if (res.status>=500) {throw Error('SERVER');}
        if (route.startsWith('/auth/')) {
            if (route.includes('refresh_token')) {throw Error('EXPIRED');}
            if (route.includes('signup')) {throw Error('SIGNUP');}
            throw Error('LOGIN');
        }
        if (res.status===401) {throw Error('EXPIRED');}
        throw Error('SCHEMA');
    }
    return res.status===204 ? null : res.json();
}
export async function authRequest(service:Service,action:'login'|'signup'|'refresh',body:Record<string,string>):Promise<Session|undefined> {
    const path=action==='signup'?'signup':'token?grant_type='+(action==='login'?'password':'refresh_token');
    // Confirmation links can redirect to the project's default Site URL. Use PKCE
    // so this redirect carries no usable session. We sign in separately by password
    // and deliberately discard the one-time verifier.
    if (action==='signup') {
        const verifier = crypto.randomUUID()+crypto.randomUUID();
        const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
        const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
            .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
        body = {...body,code_challenge:challenge,code_challenge_method:'s256'};
    }
    const value=await request(service,'/auth/v1/'+path,body);
    if (action==='signup' && !value?.access_token) {return;}
    if (!value?.access_token || !value.refresh_token || !value.user?.id || !value.user.email) {throw Error('LOGIN');}
    return {uid:value.user.id,email:value.user.email,access:value.access_token,refresh:value.refresh_token,
        expires:Date.now()+1000*(Number(value.expires_in)||3600)};
}
export const revoke = (service:Service,session:Session) =>
    request(service,'/auth/v1/logout?scope=local',{},session.access);

export function connect(service:Service,session:Session):CloudApi {
    const fields='item_id,kind,user_id,revision,payload';
    return {
        pull:(kind,after)=>request(service,'/rest/v1/xb_records?select='+fields+
            '&kind=eq.'+kind+'&revision=gt.'+after+'&order=revision.asc&limit=100',undefined,session.access),
        apply:changes=>request(service,'/rest/v1/rpc/xb_apply',{p_changes:changes},session.access)
    };
}
