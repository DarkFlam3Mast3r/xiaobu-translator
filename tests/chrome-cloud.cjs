// Run with XIAOBU_CLOUD_TEST=1 node tests/chrome-smoke.cjs.
// Two unpacked IDs in a disposable browser isolate storage, workers and accounts.
const assert = require('node:assert/strict');
const { cpSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

function fakeTransport() {
    self.rows = [];
    self.calls = [];
    self.fetch = async (address, init) => {
        if (self.offline) { throw Error('offline'); }
        const url = new URL(address);
        if (url.hostname !== 'abcdefghijklmnopqrst.supabase.co') { throw Error('Unexpected service'); }
        const path = url.pathname;
        self.calls.push(path);
        const json = value => new Response(JSON.stringify(value), {status:200});
        if (path.endsWith('/recover') || path.endsWith('/signup')) {
            const body=JSON.parse(init.body);
            const recovering=path.endsWith('/recover');
            if (body.email!=='test@example.org' || init.headers.Authorization ||
                (recovering ? Object.keys(body).length!==1 : !body.password || !body.code_challenge)) {
                return new Response(null,{status:400});
            }
            return json(recovering ? {} : {id:'test-user'});
        }
        if (path.endsWith('/token')) {
            const refreshing=url.search.includes('refresh_token');
            if (refreshing && self.expire) {return new Response(null,{status:400});}
            const id=self.other || (refreshing && self.swap) ? 'wrong-user' : 'test-user';
            return json({user:{id,email:'test@example.org'},access_token:'synthetic-access',
                refresh_token:'synthetic-refresh',expires_in:self.short ? 30:3600});
        }
        if (path.endsWith('/logout')) { return new Response(null,{status:204}); }
        if (init.headers.Authorization !== 'Bearer synthetic-access') { return new Response(null,{status:401}); }
        if (path.endsWith('xb_records')) {
            if (self.hold===true || self.hold && url.searchParams.get('kind')==='eq.'+self.hold) {
                self.hold=false;
                await new Promise(resolve=>{self.release=()=>{delete self.release;resolve();};});
            }
            const from = Number(url.searchParams.get('revision').slice(3));
            return json(self.rows.filter(r=>r.revision>from && 'eq.'+r.kind===url.searchParams.get('kind'))
                .sort((a,b)=>a.revision-b.revision).slice(0,100));
        }
        if (path.endsWith('xb_apply')) {
            return json(JSON.parse(init.body).p_changes.map(({kind,base,item_id,payload})=>{
                const old=self.rows.find(r=>r.item_id===item_id);
                if ((old?.revision??0)!==base) {return old;}
                const revision=Math.max(0,...self.rows.map(r=>r.revision))+1;
                const row={user_id:'test-user',kind,item_id,payload,revision};
                self.rows=self.rows.filter(r=>r!==old).concat(row);
                return row;
            }));
        }
        throw Error('Unknown route');
    };
}

// Replace the authorization provider only. The browser still opens its real
// identity flow and runs the deployed callback code with a synthetic, single-use code.
function stubGithub(base) {
    const launch=chrome.identity.launchWebAuthFlow.bind(chrome.identity);
    const original=fetch;
    const code=crypto.randomUUID();
    let challenge,service;
    chrome.identity.launchWebAuthFlow=async ({url,interactive})=>{
        const start=new URL(url);
        const params=start.searchParams;
        const target=new URL(params.get('redirect_to'));
        if (!interactive || start.pathname!=='/auth/v1/authorize' || params.get('provider')!=='github' ||
            params.get('code_challenge_method')!=='s256' || target.pathname!=='/github.html' ||
            target.searchParams.get('extension')!==chrome.runtime.id) {throw Error('Unexpected authorization request');}
        challenge=params.get('code_challenge');
        service=start.origin;
        target.searchParams.set('code',code);
        if (self.cancel) {target.searchParams.set('error','access_denied');}
        // Only synthetic codes are sent, even when testing the deployed callback.
        const callback=base ? new URL(target.pathname+target.search,base) : target;
        return launch({url:callback.href,interactive});
    };
    self.fetch=async(address,init)=>{
        const url=new URL(address);
        if (url.origin!==service) {return original(address,init);}
        self.calls.push(url.pathname);
        if (url.pathname==='/auth/v1/logout') {return new Response(null,{status:204});}
        if (url.pathname!=='/auth/v1/token' || url.search!=='?grant_type=pkce') {throw Error('Unexpected token call');}
        const body=JSON.parse(init.body);
        const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body.code_verifier));
        const proof=btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
        if (!challenge || challenge!==proof || body.auth_code!==code) {throw Error('Bad PKCE request');}
        challenge=undefined;
        return Response.json({user:{id:'test-github',email:'github-user@example.org'},
            access_token:'fake-token',refresh_token:'fake-refresh',provider_token:'unused',expires_in:3600});
    };
}

module.exports = async ({browser,profile,testBuild,waitFor,base}) => {
    async function device(name) {
        const path=join(profile,'device-'+name);
        cpSync(testBuild,path,{recursive:true});
        const {id}=await browser.send('Extensions.loadUnpacked',{path});
        const origin='chrome-extension://'+id+'/';
        const page=await browser.page(origin+'options.html#sync-settings');
        await page.command('Emulation.setDeviceMetricsOverride',{width:1250,height:915,deviceScaleFactor:1,mobile:false});
        await waitFor('cloud sign in',()=>page.evaluate(()=>!!document.querySelector('#xb-email')));
        const targets=(await browser.send('Target.getTargets')).targetInfos;
        const {targetId}=targets.find(t=>t.type==='service_worker' && t.url.startsWith(origin));
        const {sessionId}=await browser.send('Target.attachToTarget',{targetId,flatten:true});
        const worker=async expression=>{
            const res=await browser.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId);
            if(res.exceptionDetails) {throw Error(res.exceptionDetails.text);}
            return res.result.value;
        };
        await worker('('+fakeTransport.toString()+')()');
        const shot=async title=>{
            if(!process.env.XIAOBU_SAMPLE_DIR) {return;}
            await page.command('Page.bringToFront');
            await page.evaluate(()=>document.querySelector('#sync-settings').scrollIntoView({behavior:'instant'}));
            const res=await page.command('Page.captureScreenshot',{format:'png'});
            writeFileSync(join(process.env.XIAOBU_SAMPLE_DIR,title+'.png'),Buffer.from(res.data,'base64'));
        };
        if (process.env.XIAOBU_PUBLIC_PRESET) {
            assert.equal(await page.evaluate(()=>!document.querySelector('.xb-cloud details').open &&
                document.querySelector('#xb-key').value.startsWith('sb_publishable_') &&
                document.querySelector('#xb-url').value.endsWith('.supabase.co')),true,'missing release preset');
        }
        if(name==='A') {await shot('cloud-login');}
        if (process.env.XIAOBU_PUBLIC_PRESET) {
            assert.equal(await page.evaluate(()=>!!document.querySelector('#xb-github') &&
                !document.querySelector('#xb-account-mode')),true,'official release should sign up via GitHub');
            const bridge=process.env.XIAOBU_LIVE_BRIDGE==='1' ? null : base;
            await worker('('+stubGithub.toString()+')('+JSON.stringify(bridge)+')');
            if (name==='A') {
                await worker('self.cancel=true');
                await page.evaluate(()=>document.querySelector('#xb-github').click());
                await waitFor('cancelled sign-in',()=>page.evaluate(()=>!!document.querySelector('.xb-cloud [role="alert"]')));
                assert.deepEqual(await worker('self.calls'),[]);
                await worker('self.cancel=false');
            }
            await page.evaluate(()=>document.querySelector('#xb-github').click());
            await waitFor('GitHub sign-in without sync',()=>page.evaluate(()=>
                !!document.querySelector('#xb-enable') && document.querySelector('.xb-cloud header').innerText.includes('github-user@example.org')));
            assert.deepEqual(await worker('self.calls'),['/auth/v1/token']);
            await page.evaluate(()=>document.querySelector('.xb-cloud button.signout').click());
            await waitFor('GitHub sign-out',()=>page.evaluate(()=>!!document.querySelector('#xb-github')));
            await worker('self.calls=[]');
        }
        await page.evaluate(()=>{
            const set=(id,text)=>{
                const input=document.getElementById(id);
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,text);
                input.dispatchEvent(new Event('input',{bubbles:true}));
            };
            set('xb-url','https://abcdefghijklmnopqrst.supabase.co');
            set('xb-key','sb_publishable_test0000000000000000');
            set('xb-email','test@example.org');
        });
        await waitFor('custom server registration',()=>page.evaluate(()=>!!document.querySelector('#xb-account-mode')));
        await page.evaluate(name=>document.querySelector(name==='A'?'#xb-account-mode':'#xb-forgot').click(),name);
        await waitFor('mail form',()=>page.evaluate(name=>name==='A' ?
            document.querySelector('#xb-password')?.autocomplete==='new-password' : !document.querySelector('#xb-password'),name));
        if(name==='B') {await shot('cloud-recovery');}
        const submit=()=>page.evaluate(()=>{
            const password=document.querySelector('#xb-password');
            if (password) {password.value='synthetic-password';}
            document.querySelector('#xb-login').click();
        });
        await submit();
        await waitFor('confirmation or password recovery notice',()=>page.evaluate(name=>{
            const key=name==='A'?'xbCloudVerify':'xbCloudRecoverySent';
            return !!document.querySelector('#xb-forgot') &&
                document.querySelector('.xb-cloud').innerText.includes(chrome.i18n.getMessage(key));
        },name));
        assert.deepEqual(await worker('self.calls'),[name==='A'?'/auth/v1/signup':'/auth/v1/recover']);
        await page.evaluate(()=>document.querySelector('#xb-account-mode').click());
        await waitFor('cooldown',()=>page.evaluate(()=>!!document.querySelector('#xb-login:disabled')));
        await page.evaluate(()=>document.querySelector('#xb-account-mode').click());
        await waitFor('login remains available',()=>page.evaluate(()=>!!document.querySelector('#xb-login:enabled')));
        await worker('self.calls=[]');
        await submit();
        await waitFor('login without sync',()=>page.evaluate(()=>!!document.querySelector('#xb-enable')));
        assert.deepEqual(await worker('self.calls'),['/auth/v1/token']);
        assert.equal(await page.evaluate(()=>!!document.querySelector('#xb-password')),false);
        const message=(action,params={})=>page.evaluate((action,params)=>chrome.runtime.sendMessage(
            {type:'XB_CLOUD',action,...params}),action,params);
        const run=async()=>{
            const state=await message('sync');
            assert.ok(state.enabled && !state.error && state.last,JSON.stringify(state));
        };
        const badge=async(status,detail='')=>waitFor('cloud '+status+' '+detail,()=>page.evaluate((status,detail)=>{
            const el=document.querySelector('.xb-sync-status');
            return el?.dataset.state===status && el.textContent.includes(detail);
        },status,detail));
        const enable=async()=>{
            await badge('off');
            if (name==='A') {await worker('self.hold="history"');}
            await page.evaluate(()=>document.querySelector('#xb-enable').click());
            if (name==='A') {
                await waitFor('slow first upload',()=>worker('!!self.release'));
                await badge('syncing','1/3');
                assert.deepEqual((await message('state')).progress,{stage:'records',done:1,total:3});
                assert.ok(await page.evaluate(()=>document.querySelector('#xb-now').disabled));
                await shot('cloud-progress');
                await worker('self.release()');
            }
            await badge('synced');
            await waitFor('successful first sync',()=>page.evaluate(()=>!!document.querySelector('#xb-now:enabled')));
            const state=await message('state');
            assert.ok(state.last && !state.error,JSON.stringify(state));
        };
        const cards=()=>page.evaluate(()=>chrome.runtime.sendMessage({type:'SCTS_GET_ALL_COLLECTED_TEXT',payload:{}}));
        return {page,message,run,enable,cards,shot,worker,origin,badge};
    }
    const a=await device('A');
    const history=await browser.page(a.origin+'history.html');
    await waitFor('history UI',()=>history.evaluate(()=>!!document.querySelector('.lookup-filters')));
    assert.equal(await history.evaluate(()=>chrome.runtime.sendMessage({type:'XB_CLOUD',action:'state'})),undefined);
    const card=await a.page.evaluate(async()=>{
        await chrome.storage.local.set({audioVolume:73,lookupExcludedSites:['blocked.example'],lookupKeepSentence:true});
        return chrome.runtime.sendMessage({type:'SCTS_ADD_TO_COLLECTION',payload:{
            text:'articulate',translations:[],origin:{pageUrl:'https://example.org/essay?private',epoch:'',sentence:'a private sentence',createdAt:42}
        }});
    });
    assert.ok(card.saved);
    await a.page.evaluate(async()=>{
        const db=await new Promise(resolve=>{const r=indexedDB.open('ScTranslator');r.onsuccess=()=>resolve(r.result);});
        const tx=db.transaction('lookup-history','readwrite');
        for (const site of ['study.example','blocked.example']) {
            tx.objectStore('lookup-history').put({text:'articulate',id:'history-'+site,source:'google.com',
                result:{text:'articulate',from:'en',to:'zh-CN',result:['表达']},createdAt:99,context:'page',site,
                sentence:'private sentence',pageUrl:'https://'+site+'/read?q=private',pageTitle:'private title'});
        }
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=reject;});
        db.close();
    });
    await a.enable();
    await a.shot('cloud-active');
    const snapshot=await a.worker('self.rows');
    assert.equal(snapshot.filter(v=>v.kind==='word').length,1);
    assert.equal(snapshot.filter(v=>v.kind==='history').length,1);
    assert.ok(!/private|example\.org|blocked\.example|synthetic/.test(JSON.stringify(snapshot)));
    assert.equal(snapshot.find(v=>v.kind==='settings').payload.audioVolume,73);
    const b=await device('B');
    await b.worker('self.rows='+JSON.stringify(snapshot));
    await b.enable();
    assert.deepEqual(await b.cards(),['articulate']);
    assert.equal(await b.page.evaluate(async()=>(await chrome.storage.local.get('audioVolume')).audioVolume),73);
    await b.worker('self.offline=true');
    assert.ok((await b.page.evaluate(()=>chrome.runtime.sendMessage({type:'SCTS_TAG_WORD',payload:{text:'articulate',tag:'学习'}}))).saved);
    await b.page.evaluate(()=>chrome.runtime.sendMessage({type:'SCTS_ADD_TO_COLLECTION',payload:{text:'grit',translations:[]}}));
    await b.badge('pending','2');
    await b.page.evaluate(()=>chrome.storage.local.set({audioVolume:75,lookupKeepSentence:true}));
    await b.badge('pending','3');
    const previous=await b.message('state');
    assert.equal(previous.pending,3);
    await b.shot('cloud-pending');
    const failed=await b.message('sync');
    assert.equal(failed.error,'NETWORK');
    assert.equal(failed.last,previous.last);
    await b.badge('failed');
    await b.shot('cloud-failure');
    await b.worker('self.offline=false;self.hold="settings"');
    await b.page.evaluate(()=>document.querySelector('.xb-sync-status button').click());
    await waitFor('retry until settings',()=>b.worker('!!self.release'));
    await b.badge('syncing');
    assert.equal((await b.message('state')).progress.stage,'settings');
    assert.ok(!await b.page.evaluate(()=>document.querySelector('.xb-sync-status progress')!==null));
    await b.worker('self.release()');
    await b.badge('synced');
    const retried=await b.message('state');
    assert.ok(retried.last>previous.last && retried.pending===0 && !retried.error && !retried.progress);
    assert.deepEqual(await b.worker('self.rows.find(r=>r.kind==="word").payload.tags'),['学习']);
    await a.worker('self.rows='+JSON.stringify(await b.worker('self.rows')));
    await a.run();
    const deleted=await a.page.evaluate(async()=>{
        const db=await new Promise(resolve=>{const r=indexedDB.open('ScTranslator');r.onsuccess=()=>resolve(r.result);});
        const date=await new Promise(resolve=>{const r=db.transaction('collection').objectStore('collection').get('grit');r.onsuccess=()=>resolve(r.result.date);});
        db.close();
        return chrome.runtime.sendMessage({type:'SCTS_REMOVE_FROM_COLLECTION',payload:{text:'grit',date}});
    });
    assert.ok(deleted.saved);
    await a.run();
    await b.worker('self.rows='+JSON.stringify(await a.worker('self.rows')));
    await b.run();
    assert.deepEqual(await b.cards(),['articulate']);
    // Pause the transport just before a batch and revoke history permission.
    await b.worker('self.hold=true;self.calls=[]');
    const syncing=b.message('sync');
    await waitFor('pending poll',()=>b.worker('!!self.release'));
    await b.badge('syncing');
    const otherPage=await browser.page(b.origin+'options.html#sync-settings');
    await waitFor('reopened options reflect active worker',()=>otherPage.evaluate(()=>
        !!document.querySelector('.xb-sync-status[data-state="syncing"]') && document.querySelector('#xb-now').disabled));
    const scope={word:true,history:false,settings:false,pages:false,sentences:false};
    const reducing=b.message('enable',{scope,auto:false});
    await b.page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,75)));
    await b.worker('self.release()');
    await syncing;
    assert.equal((await reducing).scope.history,false);
    assert.equal(await b.worker('self.calls.length'),2,'old scope was used after consent changed');
    await b.badge('synced');
    await b.page.evaluate(()=>chrome.storage.local.set({audioVolume:58}));
    assert.equal((await b.message('state')).pending,0,'disabled preference counted');
    await b.message('pause');
    await b.badge('paused');
    const state=await b.message('logout');
    await b.badge('off');
    assert.ok(!state.email && !state.enabled && !/synthetic/.test(JSON.stringify(state)));
    assert.equal(await b.page.evaluate(async()=>(await chrome.alarms.getAll()).filter(v=>v.name.startsWith('xb-cloud')).length),0);
    assert.ok(!await b.page.evaluate(async()=>JSON.stringify(await chrome.storage.local.get(null)).includes('synthetic-')));
    const service={url:'https://abcdefghijklmnopqrst.supabase.co',key:'sb_publishable_test0000000000000000'};
    const login=()=>b.message('login',{service,email:'test@example.org',password:'synthetic-password'});
    await b.worker('self.other=true');
    assert.equal((await login()).error,'ACCOUNT');
    for(const flag of ['swap','expire']){
        await b.worker('self.other=false;self.short=true;self.calls=[];self.'+flag+'=true');
        assert.ok((await login()).email);
        const expired=await b.message('enable',{scope,auto:true});
        assert.equal(expired.error,'EXPIRED');
        assert.equal(expired.enabled,false);
        await b.badge('failed');
        assert.equal(await b.worker('self.calls.some(path=>path.startsWith("/rest/"))'),false);
        await b.message('logout');
        await b.worker('self.'+flag+'=false');
    }
    // Fire the scheduled alarm early in this unpacked test profile. A word
    // added during the final settings request must remain queued for another run.
    await a.page.command('Page.bringToFront');
    await a.worker('self.hold="settings"');
    await a.page.evaluate(()=>chrome.storage.local.set({audioVolume:71}));
    await a.badge('pending','1');
    await waitFor('automatic sync scheduled',()=>a.worker('chrome.alarms.get("xb-cloud-soon")'));
    await a.worker('chrome.alarms.create("xb-cloud-soon",{when:Date.now()+250})');
    await waitFor('alarm reached settings',()=>a.worker('!!self.release'));
    await a.badge('syncing');
    assert.equal((await a.message('state')).progress.stage,'settings');
    await a.page.evaluate(()=>chrome.runtime.sendMessage({type:'SCTS_ADD_TO_COLLECTION',payload:{text:'late',translations:[]}}));
    await a.worker('self.release()');
    await a.badge('pending','1');
    assert.equal(await a.worker('self.rows.find(r=>r.kind==="settings").payload.audioVolume'),71);
    await waitFor('automatic followup for late edit',()=>a.worker('chrome.alarms.get("xb-cloud-soon")'));
    await a.page.evaluate(()=>document.querySelector('#xb-now').click());
    await a.badge('synced');
    assert.equal((await a.message('state')).pending,0);
    assert.ok(await a.worker('self.rows.some(r=>r.kind==="word" && r.payload?.text==="late")'));
    console.log('Cloud browser test passed — '+(process.env.XIAOBU_PUBLIC_PRESET?'GitHub PKCE, cancellation, ':'')+'signup, recovery, cooldown, alarm, late edits, progress, pending, retry, reopened options, pause, consent, private messaging, copies A/B, preferences, offline edit, delete, logout.');
};
