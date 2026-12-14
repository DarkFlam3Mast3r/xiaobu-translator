import React from 'react';
import { getMessage } from '../../../../public/i18n';
import type { CloudState, Command } from '../../../../public/cloud/protocol';
import type { Scope } from '../../../../public/cloud/model';
import './cloud-sync.css';

const m = (key:string) => getMessage('xbCloud'+key);
const request = async (command:Command):Promise<CloudState> => {
    const result = await chrome.runtime.sendMessage({type:'XB_CLOUD',...command});
    if (!result?.scope) {throw Error('LOCAL');}
    return result;
};
const labels = {word:'Word',history:'History',settings:'Settings',pages:'Pages',sentences:'Sentences'};

const relative=new Intl.RelativeTimeFormat(chrome.i18n.getUILanguage());
function since(last:number) {
    const minutes=Math.floor((Date.now()-last)/60000);
    if (minutes<1) {return m('JustNow');}
    if (minutes<60) {return relative.format(-minutes,'minute');}
    if (minutes<1440) {return relative.format(-Math.floor(minutes/60),'hour');}
    return relative.format(-Math.floor(minutes/1440),'day');
}

function SyncStatus({state,busy,draft,act}:{
    state:CloudState; busy:boolean; draft:boolean; act:(command:Command)=>Promise<void>;
}) {
    const {email,enabled,progress,pending,last,error}=state;
    let status='off', title=m('Off'), detail='';
    let action:Command|undefined;
    const batch=progress?.stage==='records' && progress.total>0 ? progress : undefined;
    if (email && progress) {
        status='syncing';
        title=m('Syncing');
        if (batch) {detail=batch.done+'/'+batch.total;}
        else if (progress.stage==='settings') {detail=m('Settings');}
    } else if (email && error==='EXPIRED') {
        status='failed';
        title=m('ExpiredTitle');
        action={action:'logout'};
        detail=m('SignInAgain');
    } else if (enabled && error) {
        status='failed';
        title=m('Failed');
        if (!draft) {
            action={action:'sync'};
            detail=m('Retry');
        }
    } else if (enabled && (pending || !last)) {
        status='pending';
        title=m('Pending');
        if (pending) {detail=m('Count').replace('{count}',pending.toLocaleString());}
    } else if (enabled && last) {
        status='synced';
        title=m('Synced');
        detail=since(last);
    } else if (email && last) {
        status='paused';
        title=m('Paused');
    }
    const caption=detail ? title+' · '+detail : title;
    return <span className="xb-sync-status" role="status" aria-atomic="true" data-state={status}
        title={batch?m('ProgressLabel'):undefined}>
        {action ? <button type="button" disabled={busy} onClick={()=>void act(action)}>{caption}</button> : caption}
        {batch && <progress aria-label={m('ProgressLabel')} value={batch.done} max={batch.total}/>}
    </span>;
}

type Mode='login'|'signup'|'recover';
const authLabels={
    login:{intro:'Intro',submit:'Login'},
    signup:{intro:'RegisterHelp',submit:'Register'},
    recover:{intro:'RecoveryHelp',submit:'SendRecovery'}
};

export default function CloudSync() {
    const [state,setState] = React.useState<CloudState>();
    const [draft,setDraft] = React.useState<{scope:Scope;auto:boolean}>();
    const [mode,setMode] = React.useState<Mode>('login');
    const [notice,setNotice] = React.useState<'Verify'|'RecoverySent'>();
    const [cooldown,setCooldown] = React.useState(false);
    const [working,setWorking] = React.useState<Command['action']>();
    const busy=!!working;
    const [failure,setFailure] = React.useState(false);
    const [advanced,setAdvanced] = React.useState(false);
    const [editedService,setEditedService] = React.useState(false);

    // Ignore an older poll if a newer snapshot or a user action has overtaken it.
    const readId=React.useRef(0);
    const signedIn=!!state?.email;
    React.useEffect(()=>{
        const refresh = async () => {
            const id=++readId.current;
            try {
                const next=await request({action:'state'});
                if (readId.current===id) {
                    setState(next);
                    setFailure(false);
                }
            } catch {if (readId.current===id) {setFailure(true);}}
        };
        const changed=(message:unknown,sender:chrome.runtime.MessageSender)=>{
            if (sender.id===chrome.runtime.id && !sender.tab &&
                (message as {type?:string})?.type==='XB_CLOUD_CHANGED') {void refresh();}
        };
        const visible=()=>{if (!document.hidden) {void refresh();}};
        chrome.runtime.onMessage.addListener(changed);
        window.addEventListener('focus',visible);
        document.addEventListener('visibilitychange',visible);
        void refresh();
        const timer=signedIn && window.setInterval(visible,15000);
        return ()=>{
            readId.current++;
            if (timer) {window.clearInterval(timer);}
            window.removeEventListener('focus',visible);
            document.removeEventListener('visibilitychange',visible);
            chrome.runtime.onMessage.removeListener(changed);
        };
    },[signedIn]);

    React.useEffect(()=>{
        if (location.hash==='#sync-settings') {document.getElementById('sync-settings')?.scrollIntoView();}
    },[]);

    React.useEffect(()=>{
        if (!cooldown) {return;}
        const timer=window.setTimeout(()=>setCooldown(false),60000);
        return ()=>window.clearTimeout(timer);
    },[cooldown]);

    function changeMode(next:Mode) {
        setMode(next);
        setNotice(undefined);
        setState(prev=>prev && {...prev,error:undefined,verify:false});
    }
    async function act(command:Command) {
        if (busy) {return;}
        readId.current++;
        setWorking(command.action);
        setNotice(undefined);
        try {
            const next = await request(command);
            readId.current++;
            setState(next);
            setDraft(undefined);
            if (next.email) {setMode('login');setEditedService(false);}
            if (!next.email && !next.error && (next.verify || command.action==='recover')) {
                setMode('login');
                setNotice(next.verify?'Verify':'RecoverySent');
                setCooldown(true);
            }
            if (next.error==='CONFIG') {setAdvanced(true);}
            setFailure(false);
        } catch {readId.current++;setFailure(true);}
        finally {setWorking(undefined);}
    }
    if (!state) {return <div className="opt-section-row" role="status">{failure?m('LOCAL'):m('Busy')}</div>;}
    const {email,enabled,words,history,service} = state;
    const {scope,auto}=draft??state;
    const github=state.github && !editedService;
    const serviceChanged=(e:React.ChangeEvent<HTMLInputElement>)=>{
        const form=e.currentTarget.form;
        if (!form) {return;}
        const data=new FormData(form);
        const edited=data.get('url')!==service.url || data.get('key')!==service.key;
        setEditedService(edited);
        if (!edited && state.github) {changeMode('login');}
    };
    const error=failure?'LOCAL':state.error;
    const progress=failure?undefined:state.progress ?? (working==='sync' ? {stage:'starting' as const}:undefined);
    const option = (key:keyof Scope,count?:number) => (
        <label key={key}>
            <input type="checkbox" checked={scope[key]} onChange={e=>setDraft({auto,scope:{...scope,[key]:e.target.checked}})}/>
            {m(labels[key])}{count!==undefined && <span>{count.toLocaleString()}</span>}
        </label>
    );
    return <section className="xb-cloud">
        <header>
            <img src="/image/icon-48.png" alt="" width="40" height="40"/>
            <div><strong>{m('Title')}</strong>{email && <div>{email}</div>}</div>
            <SyncStatus state={{...state,progress,error}} busy={busy} draft={!!draft} act={act}/>
        </header>
        {!email ? <form onSubmit={event=>{
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const field = (name:string) => String(data.get(name)??'');
            const service={url:field('url'),key:field('key')};
            const email=field('email');
            if (mode!=='login' && cooldown) {return;}
            if (mode==='recover') {
                void act({action:'recover',email,service});
            } else {
                void act({action:mode,service,email,password:field('password')});
                (event.currentTarget.elements.namedItem('password') as HTMLInputElement).value='';
            }
        }}>
            <fieldset disabled={busy}>
                {github && mode==='login' ? <>
                    <div className="xb-github-row">
                        <button type="button" id="xb-github" onClick={()=>void act({action:'github'})}>
                            {m('GitHubSignIn')}
                            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none"
                                stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M3.5 12.5l9-9m-7 0h7v7"/>
                            </svg>
                        </button>
                        <p>{m('GitHubHelp')}</p>
                    </div>
                    <div className="xb-email-heading">{m('EmailExisting')}</div>
                </> : <p>{m(authLabels[mode].intro)}</p>}
                <div className="xb-fields">
                    <label>{m('Email')}<input type="email" name="email" required id="xb-email" autoComplete="username" placeholder="you@example.com"/></label>
                    {mode!=='recover' && <label>{m('Password')}<input key={mode} type="password" name="password" required id="xb-password"
                        minLength={mode==='signup'?8:1} autoComplete={mode==='signup'?'new-password':'current-password'}/></label>}
                </div>
                <details open={advanced || state.customService} onToggle={e=>setAdvanced(e.currentTarget.open)}>
                    <summary>{m('Project')}</summary>
                    <p>{m('Trust')}</p>
                    <div className="xb-fields">
                        <label>Project URL<input id="xb-url" name="url" type="url" required defaultValue={service.url} onChange={serviceChanged}
                            autoComplete="off" spellCheck={false} placeholder="https://….supabase.co"/></label>
                        <label>Publishable key<input id="xb-key" name="key" type="text" required defaultValue={service.key} onChange={serviceChanged}
                            autoComplete="off" spellCheck={false} placeholder="sb_publishable_…"/></label>
                    </div>
                </details>
                <div className="xb-actions">
                    <button className="primary" id="xb-login" type="submit" disabled={mode!=='login' && cooldown}>
                        {m(authLabels[mode].submit)}
                    </button>
                    {(!github || mode!=='login') && <button type="button" id="xb-account-mode" onClick={()=>changeMode(mode==='login'?'signup':'login')}>
                        {m(mode==='login'?'Register':'Existing')}
                    </button>}
                    {mode==='login' && <button type="button" id="xb-forgot" className="signout"
                        onClick={()=>changeMode('recover')}>{m('Forgot')}</button>}
                </div>
                {mode!=='login' && cooldown && <p role="status">{m('Cooldown')}</p>}
            </fieldset>
        </form> : <fieldset disabled={busy}>
            <div className="xb-choices">
                <strong>{m('Content')}</strong>
                <div>{option('word',words)}{option('history',history)}{option('settings')}</div>
                <p>{m('Detail')}</p>
            </div>
            {(scope.word || scope.history) && <div className="xb-choices">
                <strong>{m('Optional')}</strong>
                <div>{option('pages')}{option('sentences')}</div>
                <p>{m('Privacy')}</p>
            </div>}
            <div className="xb-status">
                <label title={m('AutoHelp')}><input type="checkbox" checked={auto} onChange={e=>setDraft({scope,auto:e.target.checked})}/>{m('Auto')}</label>
                {state.last && <span>{m('Last')} {new Date(state.last).toLocaleString()}</span>}
            </div>
            {enabled && state.auto && state.pending>0 && !draft && !progress && !error && <p>{m('AutoHelp')}</p>}
            {(!enabled || draft) && error!=='EXPIRED' && <p>{m('Consent')}</p>}
            <div className="xb-actions">
                {error==='EXPIRED' ? null : (!enabled || draft) ?
                    <button id="xb-enable" className="primary" disabled={!scope.word && !scope.history && !scope.settings}
                        onClick={()=>void act({action:'enable',scope,auto})}>{m(enabled?'Save':'Enable')}</button> :
                    <button id="xb-now" className="primary" disabled={!!progress} onClick={()=>void act({action:'sync'})}>{m('Now')}</button>}
                {enabled && <button onClick={()=>void act({action:'pause'})}>{m('Pause')}</button>}
                <button className="signout" onClick={()=>void act({action:'logout'})}>{m('Logout')}</button>
            </div>
        </fieldset>}
        <div aria-live="polite">
            {progress ? null : busy ? <p role="status">{m(working==='github'?'GitHubWait':'Busy')}</p> : error ?
                <p role="alert">{m(error) || m('LOCAL')}</p> : !email && notice && <p role="status">{m(notice)}</p>}
        </div>
    </section>;
}
