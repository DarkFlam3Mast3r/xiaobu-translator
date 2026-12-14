const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const chromePath = process.env.XIAOBU_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const testBuild = resolve(process.env.XIAOBU_TEST_BUILD || join(__dirname, '../build'));
const previousBuild = process.env.XIAOBU_PREVIOUS_BUILD;
const tempRoot = realpathSync(tmpdir());
const profile = mkdtempSync(join(tempRoot, 'xiaobu-chrome-'));
const extensionPath = previousBuild ? join(profile, 'unpacked-xiaobu') : testBuild;
const queries = new Map();
const words = { resilient: '有韧性的', adapt: '适应', setback: '挫折', articulate: '表达清楚' };

const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (['/github.html','/github.js'].includes(url.pathname)) {
        response.writeHead(200,{'Content-Type':url.pathname.endsWith('.js')?'application/javascript':'text/html; charset=utf-8'});
        response.end(readFileSync(join(__dirname,'../auth-page',basename(url.pathname))));
        return;
    }
    if (request.method === 'POST' && url.pathname.startsWith('/translate/')) {
        const chunks = [];
        for await (const chunk of request) { chunks.push(chunk); }
        const { text } = JSON.parse(Buffer.concat(chunks));
        queries.set(text, (queries.get(text) ?? 0) + 1);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ from: 'en', to: 'zh-CN', result: [words[text] ?? text] }));
        return;
    }
    if (url.pathname === '/practice') {
        response.writeHead(200, { 'Content-Security-Policy': "media-src 'none'", 'Content-Type': 'text/html; charset=utf-8' });
        response.end('<!doctype html><title>Learning to begin again</title><style>body{background:#fffefb;color:#273c45;margin:72px 110px;max-width:780px;font:22px/1.7 Georgia}small{font:14px sans-serif;letter-spacing:2px;color:#4b706b}h1{font-size:45px;margin:12px 0 18px}article{border-top:1px solid #cdcabc}</style><small>READING NOTES　 /　 01</small><h1>Learning to begin again</h1><article><p>It takes time to adapt after a setback and stay resilient. We articulate our ideas clearly.</p><p>Every new attempt starts with a small decision. Pick one thing to try, notice what changed, and give yourself a chance to learn.</p></article>');
        return;
    }
    const title = url.pathname === '/reading' ? '如何在变化中保持韧性' : '从挫折中学习';
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><title>' + title + '</title><article><h1>' + title + '</h1><p>resilient adapt setback</p></article>');
});

function startChrome() {
    const process = spawn(chromePath, [
        '--headless=new', '--mute-audio', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        '--disable-background-networking', '--lang=zh-CN', '--accept-lang=zh-CN', '--remote-debugging-pipe',
        '--enable-unsafe-extension-debugging', '--user-data-dir=' + profile, 'about:blank'
    ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true });
    let pendingBytes = Buffer.alloc(0);
    let diagnostics = '';
    let sequence = 0;
    const pending = new Map();
    const stopped = once(process, 'exit').catch(() => []);
    process.stderr.on('data', chunk => { diagnostics = (diagnostics + String(chunk)).slice(-3500); });
    process.stdio[3].on('error', () => undefined);
    process.stdio[4].on('data', chunk => {
        pendingBytes = Buffer.concat([pendingBytes, chunk]);
        let end = pendingBytes.indexOf(0);
        while (end >= 0) {
            const message = JSON.parse(pendingBytes.subarray(0, end).toString('utf8'));
            pendingBytes = pendingBytes.subarray(end + 1);
            const request = pending.get(message.id);
            if (request) {
                pending.delete(message.id);
                clearTimeout(request.timeout);
                if (message.error) { request.reject(new Error(message.error.message)); }
                else { request.resolve(message.result); }
            }
            end = pendingBytes.indexOf(0);
        }
    });
    const failPending = () => {
        for (const request of pending.values()) {
            clearTimeout(request.timeout);
            request.reject(new Error('Chrome closed during a DevTools command. ' + diagnostics));
        }
        pending.clear();
    };
    process.on('error', error => { diagnostics += error.message; failPending(); });
    process.on('exit', failPending);
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
        const id = ++sequence;
        const timeout = setTimeout(() => {
            pending.delete(id);
            reject(new Error(method + ' timed out. ' + diagnostics));
        }, 15000);
        pending.set(id, { resolve, reject, timeout });
        process.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
    return {
        send,
        async page(url) {
            const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
            const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
            const command = (method, params) => send(method, params, sessionId);
            await command('Page.enable');
            const { errorText } = await command('Page.navigate', { url });
            assert.equal(errorText, undefined);
            return {
                command,
                async evaluate(fn, ...args) {
                    const expression = '(' + fn + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')';
                    const { result, exceptionDetails } = await command('Runtime.evaluate', {
                        expression, awaitPromise: true, returnByValue: true
                    });
                    if (exceptionDetails) { throw new Error(result.description ?? exceptionDetails.text); }
                    return result.value;
                }
            };
        },
        async close() {
            if (process.exitCode === null) { void send('Browser.close').catch(() => undefined); }
            await Promise.race([stopped, delay(4000, null, { ref: false })]);
            if (process.exitCode === null && process.signalCode === null) { process.kill(); }
            await stopped;
        }
    };
}

async function waitFor(label, check) {
    const deadline = Date.now() + 9500;
    let detail;
    while (Date.now() < deadline) {
        try { if (await check()) { return; } }
        catch (error) { detail = error.message; }
        await delay(120);
    }
    throw new Error(label + ' did not become ready' + (detail ? ': ' + detail : ''));
}

async function measureHistory() {
    const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('ScTranslator');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
    });
    const size = 12000;
    await new Promise((resolve, reject) => {
        const transaction = db.transaction('lookup-history', 'readwrite');
        const store = transaction.objectStore('lookup-history');
        const now = Date.now();
        for (let index = 0; index < size; index += 1) {
            const text = 'reading term ' + (index % 200);
            store.add({ id: 'perf-' + index, text, source: 'fixture-a', context: 'page',
                createdAt: now + index, site: 'reading.example', pageTitle: '阅读练习',
                pageUrl: 'https://reading.example/article/' + (index % 50),
                result: { text, from: 'en', to: 'zh-CN', result: ['示例译文'] } });
        }
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
    });
    const full = () => new Promise((resolve, reject) => {
        const request = db.transaction('lookup-history').objectStore('lookup-history').getAll();
        request.onsuccess = () => resolve(request.result.sort((a, b) => b.createdAt - a.createdAt).slice(0, 60));
        request.onerror = () => reject(request.error);
    });
    const indexed = () => new Promise((resolve, reject) => {
        const request = db.transaction('lookup-history').objectStore('lookup-history').index('time').openCursor(null, 'prev');
        const records = [];
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor || records.length === 60) { resolve(records); return; }
            records.push(cursor.value);
            cursor.continue();
        };
        request.onerror = () => reject(request.error);
    });
    await full();
    await indexed();
    const allTimes = [], indexTimes = [];
    for (let iteration = 0; iteration < 9; iteration += 1) {
        const beforeFull = performance.now();
        const all = await full();
        allTimes.push(performance.now() - beforeFull);
        const beforeIndex = performance.now();
        const first = await indexed();
        indexTimes.push(performance.now() - beforeIndex);
        if (all.map(entry => entry.id).join() !== first.map(entry => entry.id).join()) { throw new Error('Benchmark results are different'); }
    }
    const median = list => list.sort((a, b) => a - b)[4];
    db.close();
    return { fixtureRecords: size, pageSize: 60, runs: 9, fullReadMedianMs: median(allTimes), indexedMedianMs: median(indexTimes) };
}


async function studyChecks(browser, extension, history, base) {
    const setOptions = values => history.evaluate(data=>chrome.storage.local.set(data),values);
    const count = async () => history.evaluate(async()=> {
        const db=await new Promise(resolve=>{const req=indexedDB.open('ScTranslator');req.onsuccess=()=>resolve(req.result);});
        const tx=db.transaction(['lookup-history','collection']);
        const events=tx.objectStore('lookup-history').count();
        const cards=tx.objectStore('collection').count();
        await new Promise(resolve=>{tx.oncomplete=resolve;});db.close();
        return [events.result,cards.result];
    });
    async function shoot(page,name) {
        if(!process.env.XIAOBU_SAMPLE_DIR){return;}
        await page.command('Page.bringToFront');
        await delay(180);
        const {data}=await page.command('Page.captureScreenshot',{format:'png'});
        writeFileSync(join(process.env.XIAOBU_SAMPLE_DIR,name+'.png'),Buffer.from(data,'base64'));
    }
    const size=(p,width,height)=>p.command('Emulation.setDeviceMetricsOverride',{width,height,mobile:false,deviceScaleFactor:1});
    await setOptions({lookupHistoryEnabled:true,lookupKeepSentence:true,lookupShortUrl:true,highlightCollectedText:true,
        enabledThirdPartyServices:[{name:'OpenAI',key:'XIAOBU-PLACEHOLDER-ONLY'}]});
    const sync = await history.evaluate(async()=>{
        const response=await chrome.runtime.sendMessage({type:'SCTS_SYNC_SETTINGS_TO_OTHER_BROWSERS',payload:{}});
        const all=await chrome.storage.sync.get(null);
        return {saved:response.saved, volume:all['xbSettings:audioVolume'], sensitive:JSON.stringify(all).includes('XIAOBU-PLACEHOLDER-ONLY'),
            transfersLocal: Object.keys(all).some(k=>k.includes('lookup')||k.includes('ThirdParty')||k.includes('customTranslate'))};
    });
    assert.deepEqual(sync,{saved:true,volume:100,sensitive:false,transfersLocal:false});
    const article=await browser.page(base+'/practice?campaign=test#fragment');
    await size(article,1060,610);
    await waitFor('compact content script',()=>article.evaluate(()=>!!document.querySelector('#xiaobu-translator-shadow')?.shadowRoot.querySelector('.translate-button')));
    const choose=async word=>{
        await article.evaluate(term=>{
            const text=document.querySelector('article p').firstChild;
            const at=text.data.indexOf(term);
            const range=new Range();
            range.setStart(text,at);range.setEnd(text,at+term.length);
            window.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));
            const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);
            window.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,clientX:680,clientY:240}));
        },word);
        await waitFor('visible translate button',()=>article.evaluate(()=>document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.translate-button').offsetWidth>0));
        await article.evaluate(()=>document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.translate-button button').click());
        await waitFor('expanded translations and toolbar star',()=>article.evaluate(text=>{
            const root=document.querySelector('#xiaobu-translator-shadow').shadowRoot;
            const rows=[...root.querySelectorAll('.translate-result__result')];
            return rows.length===2 && rows.every(row=>row.getClientRects().length>0) &&
                root.querySelector('.mt-result__head button[aria-label]')?.getAttribute('aria-label').endsWith(' '+text) &&
                !!root.querySelector('.panel__header-icons .panel-icon-btn:first-child:enabled') && !root.querySelector('.xb-others');
        },word));
        await delay(120);
    };
    await choose('resilient');
    assert.deepEqual(await count(),[7,1]);
    await choose('setback');
    await article.evaluate(()=>document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.panel__header-icons .panel-icon-btn:first-child').click());
    await waitFor('first saved word',async()=>(await count())[1]===2);
    await article.evaluate(()=>document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.xb-undo').click());
    await waitFor('safe undo',async()=>(await count())[1]===1);
    await article.evaluate(()=>document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.panel__header-icons .panel-icon-btn:first-child').click());
    await waitFor('saved again',async()=>(await count())[1]===2);
    await choose('adapt');
    await article.evaluate(()=>document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.panel__header-icons .panel-icon-btn:first-child').click());
    await waitFor('third saved word',async()=>(await count())[1]===3);
    await waitFor('quick tag ready',()=>article.evaluate(()=>!!document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.xb-tag')));
    await article.evaluate(()=>document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.xb-tag').click());
    await waitFor('tag input',()=>article.evaluate(()=>!!document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.xb-tag-form input')));
    await article.evaluate(()=>{
        const field=document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.xb-tag-form input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'阅读');
        field.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await article.evaluate(()=>document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.xb-tag-form button').click());
    await waitFor('tag saved and undo dismissed',()=>article.evaluate(()=>{
        const root=document.querySelector('#xiaobu-translator-shadow').shadowRoot;
        return root.querySelector('.xb-added-tags')?.textContent==='#阅读' && !root.querySelector('.xb-undo');
    }));
    await choose('resilient');
    await shoot(article,'panel');
    await setOptions({lookupExcludedSites:['127.0.0.1']});
    const previous=await count();await choose('adapt');
    assert.deepEqual(await count(),previous);
    await setOptions({lookupExcludedSites:[]});
    await history.command('Page.bringToFront');
    await size(history,1200,834);
    await history.command('Page.reload');
    await waitFor('captured sentence',()=>history.evaluate(()=>!!document.querySelector('.lookup-context') && document.querySelectorAll('.lookup-record').length===10));
    const sample=await history.evaluate(()=>[
        document.querySelector('.lookup-context').textContent,
        document.querySelector('.lookup-jump').getAttribute('href')]);
    assert.equal(sample[0],'It takes time to adapt after a setback and stay resilient.');
    assert.ok(sample[1].startsWith(base+'/practice#:~:text='));
    await shoot(history,'history');
    const settingsPage = await browser.page(await history.evaluate(()=>document.querySelector('a.lookup-quiet').href));
    await size(settingsPage,1240,820);
    await waitFor('direct privacy navigation',()=>settingsPage.evaluate(()=>{
        const title=document.getElementById('history');
        return !!title && title.getBoundingClientRect().top>=0 && title.getBoundingClientRect().top<220;
    }));
    await shoot(settingsPage,'privacy');
    const c = await browser.page(extension+'/collection.html');
    await size(c,1200,770);
    await waitFor('ready daily review',()=>c.evaluate(()=>!!document.querySelector('.xb-review:enabled')));
    await c.evaluate(()=>{
        const field = document.querySelector('.xb-article');
        field.value = [...field.options].find(option=>option.value.endsWith('/practice')).value;
        field.dispatchEvent(new Event('change', {bubbles:true}));
    });
    await waitFor('two words from this article',()=>c.evaluate(()=>document.querySelectorAll('.card-wrapper').length===2));
    await c.evaluate(()=>document.querySelector('.card-wrapper').click());
    await waitFor('saved source and matching sentence',()=>c.evaluate(()=>!!document.querySelector('.xb-context mark')));
    assert.equal(await c.evaluate(()=>document.querySelector('.tags__item')?.textContent.trim()),'阅读');
    await shoot(c,'vocabulary');
    await setOptions({localSpeechOnly:true});
    const speechFailure=await c.evaluate(async()=>{
        const speech=window.speechSynthesis;
        const voices = speech.getVoices;
        speech.getVoices=()=>[];
        const btn=document.querySelector('.xb-word-title button');
        const idle=btn.getAttribute('aria-label');
        btn.click();
        await new Promise(r=>setTimeout(r,1200));
        speech.getVoices=voices;
        return !btn.disabled && btn.getAttribute('aria-pressed')==='false' && btn.title!==idle && btn.hasAttribute('data-error')
            && !document.querySelector('.xb-word-title [role="alert"]');
    });
    assert.equal(speechFailure,true,'Absent local voice should show an error and allow retry');
    await setOptions({localSpeechOnly:false});
    await c.evaluate(()=>document.querySelector('.xb-review').click());
    await waitFor('hidden answer',()=>c.evaluate(()=>!!document.querySelector('.xb-study .reveal')));
    assert.equal(await c.evaluate(()=>document.querySelector('.xb-study progress').max),2);
    assert.ok(await c.evaluate(()=>!!document.querySelector('.xb-study .xb-context mark')));
    await c.evaluate(()=>document.querySelector('.xb-study .reveal').click());
    await waitFor('revealed',()=>c.evaluate(()=>!!document.querySelector('.xb-study h2')));
    await shoot(c,'review');
    await c.evaluate(()=>document.querySelector('.xb-study button.primary').click());
    await waitFor('next word',()=>c.evaluate(()=>document.querySelector('.xb-study progress')?.value===1));
    await c.command('Page.reload');
    await waitFor('ready daily review after reload',()=>c.evaluate(()=>!!document.querySelector('.xb-review:enabled')));
    await c.evaluate(()=>document.querySelector('.xb-review').click());
    await waitFor('persisted review',()=>c.evaluate(()=>document.querySelector('.xb-study progress')?.max===2));
    await setOptions({localTranslationOnly:true});
    assert.equal(await history.evaluate(async()=>!!(await chrome.runtime.sendMessage({type:'SCTS_TRANSLATE',
        payload:{text:'blocked',from:'en',to:'zh-CN',source:'fixture-a'}})).code),true);
    assert.equal(queries.get('blocked'),undefined);
    await setOptions({localTranslationOnly:false,localSpeechOnly:true});
    await article.command('Page.bringToFront');
    await choose('articulate');
    const ipaButtons = '.lookup-phonetic button';
    await waitFor('one speaker per IPA',()=>article.evaluate(sel=>
        document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelectorAll(sel).length===2,ipaButtons));
    const sounds=await article.evaluate(sel=>[...document.querySelector('#xiaobu-translator-shadow').shadowRoot
        .querySelectorAll(sel)].map(b=>b.getAttribute('aria-label')),ipaButtons);
    assert.ok(sounds[0].includes('ɫeɪt') && sounds[1].includes('ɫət'));
    await shoot(article,'pronunciations');
    const clickSpeaker = async index => {
        const point = await article.evaluate((sel,i)=>{
            const button = document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelectorAll(sel)[i];
            button.scrollIntoView({block:'nearest'});
            const r = button.getBoundingClientRect();
            return {x:r.x+r.width/2,y:r.y+r.height/2};
        },ipaButtons,index);
        for (const type of ['mousePressed','mouseReleased']) {
            await article.command('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
        }
    };
    const playing = () => article.evaluate(sel => [...document.querySelector('#xiaobu-translator-shadow').shadowRoot
        .querySelectorAll(sel)].map(b=>b.hasAttribute('data-error')?'error':b.getAttribute('aria-pressed')),ipaButtons);
    for (const index of [0,1]) {
        await clickSpeaker(index);
        await waitFor('speaker active',async()=>(await playing())[index]==='true');
        await waitFor('finished with restrictive media policy',async()=>(await playing())[index]!=='true');
        assert.deepEqual(await playing(),['false','false']);
    }
    await clickSpeaker(0);
    await clickSpeaker(1);
    assert.deepEqual(await playing(),['false','true']);
    await clickSpeaker(1);
    assert.deepEqual(await playing(),['false','false']);
    const storeWord = await count();
    await article.evaluate(()=>document.querySelector('#xiaobu-translator-shadow').shadowRoot.querySelector('.panel__header-icons .panel-icon-btn:first-child').click());
    await waitFor('saved word with multiple readings', async()=>(await count())[1] === storeWord[1]+1);
    const verifyReadings = async (page, selector) => {
        await waitFor('both pronunciation buttons in '+selector,()=>page.evaluate(sel=>document.querySelectorAll(sel).length===2,selector));
        assert.deepEqual(await page.evaluate(sel=>[...document.querySelectorAll(sel)].map(b=>b.getAttribute('aria-label')),selector),sounds);
        await page.evaluate(sel=>document.querySelectorAll(sel)[1].click(),selector);
        await waitFor('second pronunciation plays',()=>page.evaluate(sel=>
            document.querySelectorAll(sel)[1].getAttribute('aria-pressed')==='true',selector));
        await waitFor('pronunciation finishes',()=>page.evaluate(sel=>{
            const b=document.querySelectorAll(sel)[1];
            return b.getAttribute('aria-pressed')==='false' && !b.hasAttribute('data-error');
        },selector));
    };
    await history.command('Page.bringToFront');
    await history.command('Page.reload');
    await verifyReadings(history,'.lookup-record .lookup-phonetic button[aria-label*="articulate"]');
    await shoot(history,'history-multi');
    await c.command('Page.bringToFront');
    await c.command('Page.reload');
    await waitFor('saved articulate card',()=>c.evaluate(()=>[...document.querySelectorAll('.card-wrapper')].some(b=>b.textContent.includes('articulate'))));
    await c.evaluate(()=>[...document.querySelectorAll('.card-wrapper')].find(b=>b.textContent.includes('articulate')).click());
    await verifyReadings(c,'.xb-word-title .lookup-phonetic button');
    await shoot(c,'vocabulary-multi');
    await c.evaluate(()=>document.querySelector('.xb-review').click());
    await waitFor('review with new term',()=>c.evaluate(()=>!!document.querySelector('.xb-study h1')));
    for(let i=0;i<4;i++){
        const title=await c.evaluate(()=>document.querySelector('.xb-study h1')?.textContent);
        if(title==='articulate'){break;}
        await c.evaluate(()=>document.querySelector('.xb-study .reveal').click());
        await waitFor('answer for previous word',()=>c.evaluate(()=>!!document.querySelector('.xb-study h2')));
        await c.evaluate(()=>document.querySelector('.xb-study button.primary').click());
        await waitFor('next term',()=>c.evaluate(term=>document.querySelector('.xb-study h1')?.textContent!==term,title));
    }
    await verifyReadings(c,'.xb-study .lookup-phonetic button');
    await shoot(c,'review-multi');
    await setOptions({localSpeechOnly:false});
    console.log('Checked separate IPA playback in the panel, history, saved words and review.');
    console.log('Chrome study checks passed: safe sync, privacy, context, exclusion, undo, quick tags, article filters, voice errors, local-only and scheduled review.');
}

async function main() {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    let browser = startChrome();
    try {
        if (process.env.XIAOBU_CLOUD_TEST) {
            return await require('./chrome-cloud.cjs')({ browser, profile, testBuild, waitFor, base });
        }
        if (previousBuild) { cpSync(previousBuild, extensionPath, { recursive: true }); }
        console.log('Browser', (await browser.send('Browser.getVersion')).product);
        const { id } = await browser.send('Extensions.loadUnpacked', { path: extensionPath });
        const extension = 'chrome-extension://' + id;
        const history = await browser.page(extension + '/history.html');
        await waitFor('lookup history and default settings', async () => history.evaluate(async () =>
            !!document.querySelector('.lookup-filters') && !!(await chrome.storage.local.get('multipleTranslateSourceList')).multipleTranslateSourceList));
        assert.equal(await history.evaluate(() => chrome.runtime.getManifest().homepage_url), undefined);
        await waitFor('lookup history entry in toolbar context menu', () => history.evaluate(async () => {
            await chrome.contextMenus.update('action_open_lookup_history', { visible: true });
            return true;
        }));
        const options = await browser.page(extension + '/options.html');
        await waitFor('local About and upstream labels', () => options.evaluate(() =>
            !!document.querySelector('#more') && !!document.querySelector('a[href="https://github.com/chunibyocola/sc-translator-crx"]')));
        const externalLinks = await options.evaluate(() => [...document.querySelectorAll('a[href^="https://"]')]
            .map(link => ({ url: link.href, label: link.textContent.trim() })));
        assert.equal(externalLinks.length, 5);
        for (const link of externalLinks) {
            assert.match(link.url, /^https:\/\/github\.com\/chunibyocola\/sc-translator-crx(?:\/discussions\/\d+)?$/);
            assert.match(link.label, /GitHub/);
        }
        await history.evaluate(origin => chrome.storage.local.set({
            multipleTranslateSourceList: ['fixture-a', 'fixture-b'],
            multipleTranslateFrom: 'en', multipleTranslateTo: 'zh-CN',
            customTranslateSourceList: [
                { name: '本地测试 A', source: 'fixture-a', url: origin + '/translate/a' },
                { name: '本地测试 B', source: 'fixture-b', url: origin + '/translate/b' }
            ],
            autoPlayAudio: false,
            lookupHistoryEnabled: true
        }), base);

        const sources = [await browser.page(base + '/reading'), await browser.page(base + '/notes')];
        for (const source of sources) {
            await waitFor('injected translation panel', () => source.evaluate(() =>
                !!document.querySelector('#xiaobu-translator-shadow')?.shadowRoot?.querySelector('.translate-button')));
        }
        const sendLookup = (route, text) => history.evaluate(async (url, word) => {
            const [tab] = await chrome.tabs.query({ url });
            if (!tab?.id) { throw new Error('fixture tab missing'); }
            await chrome.tabs.sendMessage(tab.id, { type: 'SCTS_CONTEXT_MENUS_CLICKED', payload: { text: word } });
        }, base + route, text);
        const stored = () => history.evaluate(() => new Promise((resolve, reject) => {
            const open = indexedDB.open('ScTranslator');
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
                const db = open.result;
                const request = db.transaction('lookup-history').objectStore('lookup-history').count();
                request.onsuccess = () => { db.close(); resolve(request.result); };
                request.onerror = () => { db.close(); reject(request.error); };
            };
        }));
        const lookups = [['/reading', 'resilient'], ['/reading', 'resilient'], ['/notes', 'resilient'], ['/reading', 'adapt'], ['/notes', 'setback']];
        for (const [index, [route, word]] of lookups.entries()) {
            await sendLookup(route, word);
            await waitFor('stored lookup ' + (index + 1), async () => await stored() === index + 1);
        }
        assert.equal(queries.get('resilient'), 4, 'Same-page repeat uses the cached results for both sources');
        await history.command('Page.reload');
        await waitFor('history groups', () => history.evaluate(() =>
            document.querySelectorAll('.lookup-card').length === 2 && document.querySelectorAll('.lookup-record').length === 5));
        await waitFor('legacy-style records receive local phonetics', () => history.evaluate(() =>
            document.querySelectorAll('.lookup-phonetic').length === 5));
        const spoken = await history.evaluate(() => {
            const synthesis = window.speechSynthesis;
            const read = [];
            const original = synthesis.speak;
            const originalVoices = synthesis.getVoices;
            const Utterance = window.SpeechSynthesisUtterance;
            window.SpeechSynthesisUtterance = class { constructor(text) {this.text=text;} };
            synthesis.getVoices = () => [{localService:true,lang:'en-US'}];
            synthesis.speak = utterance => read.push([utterance.text, utterance.lang]);
            const row = [...document.querySelectorAll('.lookup-record')]
                .find(item => item.querySelector('strong').textContent === 'adapt');
            const control = row.querySelector('.lookup-speech');
            control.click();
            control.click();
            synthesis.speak = original;
            synthesis.getVoices = originalVoices;
            window.SpeechSynthesisUtterance = Utterance;
            return read;
        });
        assert.deepEqual(spoken, [['adapt', 'en-US']]);
        await history.evaluate(() => [...document.querySelectorAll('.lookup-record')]
            .find(row => row.querySelector('strong').textContent === 'resilient').querySelector('.lookup-save').click());
        await waitFor('saved state on all copies of the word', () => history.evaluate(() =>
            document.querySelectorAll('.lookup-record-saved').length === 3));
        if (process.env.XIAOBU_PREVIEW) {
            await history.command('Page.bringToFront');
            await history.command('Emulation.setDeviceMetricsOverride', { width: 1340, height: 850, deviceScaleFactor: 1, mobile: false });
            await waitFor('preview content', () => history.evaluate(() =>
                document.querySelectorAll('.lookup-record-saved').length === 3 && document.querySelectorAll('.lookup-phonetic').length === 5));
            const screenshot = await history.command('Page.captureScreenshot', { format: 'png' }).catch(error => {
                console.warn('Optional preview could not be captured:', error.message);
                return null;
            });
            if (screenshot) { writeFileSync(process.env.XIAOBU_PREVIEW, Buffer.from(screenshot.data, 'base64')); }
        }
        const collection = await browser.page(extension + '/collection.html');
        await waitFor('lookup count on the vocabulary card', () => collection.evaluate(() =>
            document.querySelector('.card__lookup-count')?.textContent.trim().endsWith('3')));
        await collection.evaluate(() => document.querySelector('.card-wrapper').click());
        await waitFor('source history link from the word', () => collection.evaluate(() =>
            document.querySelector('.collection-lookup-stats a')?.href.endsWith('history.html?text=resilient')));
        await history.evaluate(() => document.querySelectorAll('.lookup-mode button')[1].click());
        await waitFor('time view with source links', () => history.evaluate(() =>
            document.querySelectorAll('.lookup-card').length === 1 && document.querySelectorAll('.lookup-record-origin a').length === 5));
        const separate = await browser.page(extension + '/separate.html?text=adapt');
        await waitFor('separate translation result', () => separate.evaluate(() => document.body.textContent.includes('适应')));
        await waitFor('separate translation is recorded', async () => await stored() === 6);
        await history.evaluate(() => document.querySelector('.lookup-setting input').click());
        await waitFor('recording disabled', () => history.evaluate(async () =>
            (await chrome.storage.local.get('lookupHistoryEnabled')).lookupHistoryEnabled === false));
        await sendLookup('/reading', 'setback');
        await waitFor('translated while history is disabled', () => sources[0].evaluate(() =>
            document.querySelector('#xiaobu-translator-shadow')?.shadowRoot?.textContent.includes('挫折')));
        assert.equal(await stored(), 6);
        if (previousBuild) {
            console.log('Testing upgrade from', await history.evaluate(()=>chrome.runtime.getManifest().version));
            await history.evaluate(async()=>{
                const db=await new Promise(resolve=>{const req=indexedDB.open('ScTranslator');req.onsuccess=()=>resolve(req.result);});
                const tx=db.transaction('collection','readwrite');
                const store=tx.objectStore('collection');
                const request=store.get('resilient');
                request.onsuccess=()=>store.put({...request.result, tags:['旧标签'],note:'旧笔记'});
                await new Promise((done,fail)=>{tx.oncomplete=done;tx.onabort=fail;});
                db.close();
            });
        }
        await browser.close();
        if (previousBuild) { cpSync(testBuild,extensionPath,{recursive:true}); }
        browser = startChrome();
        const afterRestart = await browser.send('Extensions.loadUnpacked', { path: extensionPath });
        assert.equal(afterRestart.id, id);
        const targetVersion = require('../package.json').version;
        // Chrome may still be replacing the previous registration when loadUnpacked returns.
        if (previousBuild) {
            const worker = extension + '/background-' + targetVersion + '.js';
            await waitFor('versioned worker registration after upgrade', async () => {
                const { targetInfos } = await browser.send('Target.getTargets');
                return targetInfos.some(info => info.type === 'service_worker' && info.url === worker);
            });
        }
        const reopened = await browser.page(extension + '/history.html');
        await waitFor('records and vocabulary persisted across browser restart', () => reopened.evaluate(() =>
            document.querySelectorAll('.lookup-record').length === 6 && document.querySelectorAll('.lookup-record-saved').length === 3));
        console.log('Chrome smoke passed: toolbar menu, options links, lookup history, pronunciation, speech button, collection, pause, and restart.');
        assert.equal(await reopened.evaluate(()=>chrome.runtime.getManifest().version),targetVersion);
        assert.equal(await reopened.evaluate(()=>chrome.runtime.getManifest().background.service_worker),'background-'+targetVersion+'.js');
        if (previousBuild) {
            await waitFor('activated worker after upgrade', () => reopened.evaluate(async () => {
                const reg = await navigator.serviceWorker.getRegistration();
                const file = chrome.runtime.getManifest().background.service_worker;
                return reg?.active?.state === 'activated' && reg.active.scriptURL === chrome.runtime.getURL(file);
            }));
        }
        await waitFor('new background worker and vocabulary stats',()=>reopened.evaluate(async()=>{
            const result=await chrome.runtime.sendMessage({type:'SCTS_IS_COLLECTED',payload:{text:'resilient'}});
            return result?.isCollected && result?.activity?.total===3;
        }));
        if (previousBuild) {
            const check=await reopened.evaluate(async()=>{
                const db=await new Promise(resolve=>{const req=indexedDB.open('ScTranslator');req.onsuccess=()=>resolve(req.result);});
                const tx=db.transaction('collection','readonly');
                const request=tx.objectStore('collection').get('resilient');
                await new Promise((done,fail)=>{tx.oncomplete=done;tx.onabort=fail;});
                db.close();
                const opts=await chrome.storage.local.get(['lookupHistoryEnabled','multipleTranslateSourceList']);
                return [request.result.tags,request.result.note,opts.lookupHistoryEnabled,opts.multipleTranslateSourceList,db.version];
            });
            assert.deepEqual(check,[['旧标签'],'旧笔记',false,['fixture-a','fixture-b'],5]);
            console.log('Upgrade to',targetVersion,'verified with same ID, new worker, original history, vocabulary, notes, tags, pause setting and providers.');
        }
        await studyChecks(browser,extension,reopened,base);
        console.log('Benchmark', JSON.stringify(await reopened.evaluate(measureHistory)));
    }
    finally {
        await browser.close();
        server.close();
        const resolved = realpathSync(profile);
        if (dirname(resolved) === tempRoot && basename(resolved).startsWith('xiaobu-chrome-')) {
            try { rmSync(resolved, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }); }
            catch { console.warn('Temporary browser profile remains at', resolved); }
        }
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
