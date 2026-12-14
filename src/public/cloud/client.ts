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
        const mail=route==='/auth/v1/signup' || route==='/auth/v1/recover';
        if (res.status>=500) {throw Error(mail?'MAIL_FAILED':'SERVER');}
        if (route.startsWith('/auth/')) {
            // Never display the provider's message or include it in the worker response.
            const failure=await res.json().catch(()=>null);
            const code=failure?.error_code ?? failure?.code;
            if (code==='over_email_send_rate_limit') {throw Error('LIMIT');}
            if (code==='email_address_not_authorized') {throw Error('MAIL_CONFIG');}
            if (code==='email_not_confirmed') {throw Error('UNCONFIRMED');}
            if (route==='/auth/v1/recover') {throw Error('MAIL_FAILED');}
            if (route.includes('grant_type=pkce')) {throw Error('GITHUB');}
            if (route.includes('refresh_token')) {throw Error('EXPIRED');}
            if (route.includes('signup')) {throw Error('SIGNUP');}
            throw Error('LOGIN');
        }
        if (res.status===401) {throw Error('EXPIRED');}
        throw Error('SCHEMA');
    }
    return res.status===204 || route==='/auth/v1/recover' ? null : res.json();
}
// Supabase sends the recovery link to the project's configured Site URL.
export async function requestRecovery(service:Service,email:string):Promise<void> {
    await request(service,'/auth/v1/recover',{email});
}

async function proofKey() {
    const verifier=crypto.randomUUID()+crypto.randomUUID();
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
    const challenge=btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    return {verifier,challenge};
}

export async function authRequest(service:Service,action:'login'|'signup'|'refresh',body:Record<string,string>):Promise<Session|undefined> {
    const path=action==='signup'?'signup':'token?grant_type='+(action==='login'?'password':'refresh_token');
    // Confirmation links can redirect to the project's default Site URL. Use PKCE
    // so this redirect carries no usable session. We sign in separately by password
    // and deliberately discard the one-time verifier.
    if (action==='signup') {
        const {challenge}=await proofKey();
        body = {...body,code_challenge:challenge,code_challenge_method:'s256'};
    }
    const value=await request(service,'/auth/v1/'+path,body);
    if (action==='signup' && !value?.access_token) {return;}
    return parseSession(value);
}

// Extract only the Supabase session. Do not persist the provider's access token.
function parseSession(value: {access_token:string;refresh_token:string;user:{id:string;email:string};expires_in:number}):Session {
    if (!value?.access_token || !value.refresh_token || !value.user?.id || !value.user.email) {throw Error('LOGIN');}
    return {uid:value.user.id,email:value.user.email,access:value.access_token,refresh:value.refresh_token,
        expires:Date.now()+1000*(Number(value.expires_in)||3600)};
}
// Every unpacked copy has its own extension ID. The bridge sends only the
// short-lived code back to this Chrome identity window. The verifier stays here.
export async function githubLogin(service:Service,bridge:string,
    identity:Pick<typeof chrome.identity,'getRedirectURL'|'launchWebAuthFlow'>=chrome.identity):Promise<Session> {
    const {url}=endpoint(service);
    const callback=identity.getRedirectURL('github');
    const id=/^https:\/\/([a-p]{32})\.chromiumapp\.org\/github$/.exec(callback)?.[1];
    if (!id || !/^https:\/\/[a-z0-9.-]+\/github\.html$/.test(bridge)) {throw Error('CONFIG');}
    const nonce=crypto.randomUUID();
    const {challenge,verifier}=await proofKey();
    const redirect=new URL(bridge);
    redirect.searchParams.set('extension',id);
    redirect.searchParams.set('nonce',nonce);
    const start=new URL(url+'/auth/v1/authorize');
    start.search=new URLSearchParams({
        provider:'github',redirect_to:redirect.href,
        code_challenge:challenge,code_challenge_method:'s256'
    }).toString();
    let result:string|undefined;
    try {
        result=await identity.launchWebAuthFlow({url:start.href,interactive:true});
    } catch {throw Error('GITHUB_CANCELLED');}
    if (!result?.startsWith(callback+'#')) {throw Error('GITHUB');}
    const params=new URLSearchParams(result.slice(callback.length+1));
    const code=params.get('code')??'';
    if (params.get('nonce')!==nonce || params.has('error') || params.getAll('code').length!==1 ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(code)) {throw Error('GITHUB');}
    return parseSession(await request(service,'/auth/v1/token?grant_type=pkce',{auth_code:code,code_verifier:verifier}));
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
