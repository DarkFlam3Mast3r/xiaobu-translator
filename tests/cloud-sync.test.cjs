const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
require('fake-indexeddb/auto');

require.extensions['.ts'] = (module, filename) => {
    const { code } = babel.transformSync(fs.readFileSync(filename, 'utf8'), {
        filename,
        configFile: false,
        babelrc: false,
        presets: ['@babel/preset-typescript'],
        plugins: ['@babel/plugin-transform-modules-commonjs']
    });
    module._compile(code, filename);
};

const { mergeWord, projectWord, projectHistory, projectSettings, remoteKey, mergeSettings } = require('../src/public/cloud/model.ts');
const { endpoint, authRequest, requestRecovery } = require('../src/public/cloud/client.ts');
const options = { word:true,history:true,settings:true,pages:false,sentences:false };
const origin={createdAt:8,pageUrl:'https://user:pwd@example.org/article?secret=q#frag',pageTitle:'Reading',sentence:'We articulate our ideas.'};
const result={text:'articulate',result:['表达清楚'],from:'en',to:'zh-CN',key:'never',example:['long']};
const word={text:'articulate',translations:[{source:'google.com',translateRequest:{status:'finished',result}}],date:8,origin,note:'old',tags:['A']};
const entry={id:'id-1',text:'articulate',source:'google.com',result,context:'page',...origin,site:'example.org'};
test('隐私范围按字段收窄，不上传来源、网页参数、原句、凭据或整页缓存',()=>{
    const value=projectWord(word,options);
    const item=projectHistory(entry,options);
    const raw=JSON.stringify({value,item});
    for(const name of ['example.org','pageTitle','sentence','Reading','never','secret','pwd']) assert.ok(!raw.includes(name),name);
    assert.equal(item.result.example,undefined);
    assert.equal(projectWord(word,{...options,pages:true}).page.pageUrl,'https://example.org/article');
    assert.equal(projectHistory(entry,{...options,sentences:true}).sentence,origin.sentence);
    assert.equal(projectHistory(entry,{...options,sentences:true}).page,undefined);
    const settings=projectSettings({audioVolume:88,sourceParamsCache:{},customTranslateSourceList:[{key:'never'}],localSpeechOnly:true,lookupKeepSentence:true,customizeStyleText:'secret'});
    assert.deepEqual(settings,{audioVolume:88});
});
test('三方合并按字段保留并发笔记、标签增删及最新复习，重放不重复', async()=>{
    const base=projectWord(word,options);
    const local={...base,note:'mine',tags:['B'],review:{at:21,due:31,known:true,streak:2}};
    const cloud={...base,note:'theirs',tags:['A','C'],review:{at:20,due:40,known:false,streak:0}};
    const merged=mergeWord(base,local,cloud);
    assert.deepEqual(merged.tags.sort(),['B','C']);
    assert.ok(merged.note.includes('mine')&&merged.note.includes('theirs'));
    assert.equal(merged.review.at,21);
    assert.deepEqual(mergeWord(cloud,merged,cloud),merged);
    assert.equal(mergeWord(base,local,null),null);
    assert.equal(mergeWord(base,null,cloud),null);
    assert.equal(mergeWord(undefined,null,cloud).note,'theirs');
    assert.equal(mergeWord(base,local,base).note,'mine');
    assert.equal(mergeWord(base,base,cloud).note,'theirs');
    assert.equal(await remoteKey('word','Grit'),await remoteKey('word','grit'));
    assert.notEqual(await remoteKey('word','US'),await remoteKey('word','us'));
    assert.deepEqual(mergeSettings({audioVolume:5,userLanguage:'en'},{audioVolume:60,userLanguage:'en'},{audioVolume:5,userLanguage:'ja'}),{audioVolume:60,userLanguage:'ja'});
});
test('仅接受 Supabase 项目域名及公开凭据，登录不跟随重定向，服务错误不回显密码',async t=>{
    const config={url:'https://abcdefghijklmnopqrst.supabase.co',key:'sb_publishable_test0000000000000000'};
    assert.equal(endpoint({...config,url:config.url+'/'}).url,config.url);
    for (const url of ['https://evil.example','http://abcdefghijklmnopqrst.supabase.co', config.url+'.example.org',config.url+'/rest','https://user:pass@abcdefghijklmnopqrst.supabase.co']) {
        assert.throws(()=>endpoint({...config,url}));
    }
    assert.throws(()=>endpoint({...config,key:'sb_secret_xxxxxxxxxxxxxxxxxxxxxxx'}));
    const original=global.fetch;t.after(()=>{global.fetch=original;});
    global.fetch=async(url,opt)=>{
        assert.equal(opt.redirect,'error');
        assert.equal(opt.credentials,'omit');
        assert.ok(!url.includes('hiddenpassword'));
        return new Response('hiddenpassword',{status:400});
    };
    await assert.rejects(authRequest(config,'login',{email:'hello@example.org',password:'hiddenpassword'}),err=>!err.message.includes('hiddenpassword'));
});

// Each integration case gets a separate profile, even when filtered by --test-name-pattern.
test.beforeEach(async()=>{
    const db=require('../src/public/sc-indexed-db.ts').default;
    await db.withTransaction(['xb-cloud','xb-outbox','collection','lookup-history'],'readwrite',tx=>{
        for (const name of tx.objectStoreNames) {tx.objectStore(name).clear();}
    });
});

test('本机写入持久化待传标记，首传合并、离线重试、重放、删除、不同账号保护',async()=>{
    const db=require('../src/public/sc-indexed-db.ts').default;
    const {enableSync, syncRecords, pendingCount}=require('../src/public/cloud/engine.ts');
    const {patchWord}=require('../src/public/vocabulary.ts');
    const {recordLookup,clearLookupHistory}=require('../src/public/lookup-history.ts');
    const uid='00000000-0000-0000-0000-000000000001',owner='app:'+uid;
    const rows = new Map();
    let revision=0, fail=false, pushes=0;
    const api={
        pull:async(kind,cursor)=>[...rows.values()].filter(x=>x.kind===kind&&x.revision>cursor).sort((a,b)=>a.revision-b.revision),
        apply:async batch=>{
            pushes+=batch.length;
            const result=batch.map(({kind,item_id,base,payload})=>{
                const old=rows.get(item_id);
                if ((old?.revision??0)===base) { rows.set(item_id,{kind,item_id,user_id:uid,revision:++revision,payload}); }
                return rows.get(item_id);
            });
            if (fail) {throw Error('NETWORK');}
            return result;
        }
    };
    const scope={...options,settings:false};
    await db.add('collection',word);
    await recordLookup(entry);
    assert.equal(await pendingCount(scope),0);
    await enableSync(owner,scope);
    await assert.rejects(enableSync('different',scope),/ACCOUNT/);
    assert.equal(await pendingCount(scope),2);
    fail=true;
    await assert.rejects(syncRecords(api,uid,scope,[]),/NETWORK/);
    fail=false;
    await syncRecords(api,uid,scope,[]);
    assert.equal(rows.size,2);
    assert.ok(!JSON.stringify([...rows.values()]).includes('example.org'));
    const sent=pushes;
    await syncRecords(api,uid,scope,[]);
    assert.equal(pushes,sent);
    assert.equal(await pendingCount(scope),0);
    const hash=await remoteKey('word',word.text);
    const {writeReview}=require('../src/public/vocabulary.ts');
    const {schedule,restoreReview,fresh}=require('../src/public/study.ts');
    const scored=await writeReview(word,schedule(undefined,'hard',Date.now(),true));
    assert.equal(await pendingCount(scope),1);
    await syncRecords(api,uid,scope,[]);
    const uploaded=rows.get(hash).payload;
    assert.deepEqual(uploaded.review,scored.review);
    assert.equal(uploaded.review.hinted,true);
    assert.equal(uploaded.sentence,undefined);
    const reverted=await writeReview(scored,restoreReview(undefined,scored.review,Date.now()));
    await syncRecords(api,uid,scope,[]);
    assert.ok(fresh(rows.get(hash).payload.review));
    assert.equal(rows.get(hash).payload.review.at,reverted.review.at);
    const row=rows.get(hash);
    await patchWord(word.text,{note:'local',previousNote:'old'});
    rows.set(hash,{...row,revision:++revision,payload:{...row.payload,note:'cloud'}});
    await syncRecords(api,uid,scope,[]);
    const saved=await db.get('collection',word.text);
    assert.ok(saved.note.includes('local') && saved.note.includes('cloud'));
    assert.equal(saved.origin.pageUrl,origin.pageUrl);
    await clearLookupHistory();
    const historyKey=await remoteKey('history',entry.id);
    const cleared=await require('../src/public/cloud/engine.ts').readMeta('history:'+historyKey);
    assert.ok(!JSON.stringify(cleared).includes(entry.text),'cleared history content in sync metadata');
    await syncRecords(api,uid,scope,[]);
    assert.equal(rows.get(await remoteKey('history',entry.id)).payload,null);
    await patchWord(word.text,{tag:'new'});
    rows.set(hash,{...row,revision:++revision,payload:null});
    await syncRecords(api,uid,scope,[]);
    assert.equal(await db.get('collection',word.text),undefined);
    assert.equal(await pendingCount(scope),0);
});

test('注册确认使用 PKCE，邮件回跳不包含可直接登录的令牌',async t=>{
    const original=global.fetch; t.after(()=>{global.fetch=original;});
    let body;
    global.fetch=async(url,init)=>{body=JSON.parse(init.body);return Response.json({id:'awaiting-confirmation'});};
    const config={url:'https://abcdefghijklmnopqrst.supabase.co',key:'sb_publishable_test0000000000000000'};
    assert.equal(await authRequest(config,'signup',{email:'test@example.org',password:'synthetic-password'}),undefined);
    assert.equal(body.code_challenge_method,'s256');
    assert.match(body.code_challenge,/^[a-zA-Z0-9_-]{43}$/);
    assert.ok(!('code_verifier' in body));
});

test('设备重新启用来源时，取回原云端上下文且不反复发送空修改', async()=>{
    const db=require('../src/public/sc-indexed-db.ts').default;
    const {enableSync,syncRecords,pendingCount}=require('../src/public/cloud/engine.ts');
    const uid='00000000-0000-0000-0000-000000000001';
    const key='restore', id=await remoteKey('word',key);
    const context={...options,pages:true,sentences:true,history:false};
    const hidden={...options,history:false};
    const row={item_id:id,kind:'word',user_id:uid,revision:100,payload:projectWord({...word,text:key},context)};
    let calls=0;
    const api={pull:async(kind,rev)=>rev<100?[row]:[],apply:async batch=>{
        calls++;
        if (calls>2) {throw Error('repeat');}
        return batch.map(()=>row);
    }};
    await enableSync('app:'+uid,hidden);
    await syncRecords(api,uid,hidden,[]);
    assert.equal((await db.get('collection',key)).origin,undefined);
    await enableSync('app:'+uid,context);
    await syncRecords(api,uid,context,[]);
    assert.equal(calls,0);
    assert.equal((await db.get('collection',key)).origin.sentence,origin.sentence);
    assert.equal(await pendingCount(context),0);
});

test('恢复同步只传还存在的记录，保留请求期间的编辑，分页拿完同批查询',async()=>{
    const db=require('../src/public/sc-indexed-db.ts').default;
    const {enableSync,syncRecords,pendingCount,readMeta}=require('../src/public/cloud/engine.ts');
    const {upsertCollectedText,recordLookup,deleteLookup}=require('../src/public/lookup-history.ts');
    const {patchWord}=require('../src/public/vocabulary.ts');
    const uid='00000000-0000-0000-0000-000000000001';
    await enableSync('app:'+uid,options);
    const records=[];
    for(let i=0;i<107;i++) {
        const data=projectHistory({...entry,id:'event-'+i},options);
        records.push({user_id:uid,kind:'history',item_id:await remoteKey('history',data.id),payload:data,revision:1000+i});
    }
    const api={
        pull:async(kind,cursor)=>records.filter(x=>x.kind===kind&&x.revision>cursor).slice(0,100),
        apply:async changes=>Promise.all(changes.map(async change=>{
            if (change.payload?.text==='cactus' && !change.payload.tags.length) {await patchWord('cactus',{tag:'during'});}
            const saved={...change,revision:2000+records.length,user_id:uid};
            records.push(saved);
            return saved;
        }))
    };
    await upsertCollectedText('cactus',[]);
    await recordLookup({...entry,id:'cancelled'});
    await deleteLookup('cancelled');
    await syncRecords(api,uid,options,[]);
    assert.equal((await db.get('lookup-history','event-106')).text,entry.text);
    assert.equal(await readMeta('cursor:history'),1106);
    assert.deepEqual(records.findLast(row=>row.payload?.text==='cactus').payload.tags,['during']);
    assert.equal(await pendingCount(options),0);
    assert.equal(records.filter(v=>v.kind==='history').length,107);
});

test('相同单词的两种大小写合并时不会覆盖旧笔记，缩写独立',async()=>{
    const db=require('../src/public/sc-indexed-db.ts').default;
    const {enableSync,syncRecords,pendingCount}=require('../src/public/cloud/engine.ts');
    const {mergeVocabulary}=require('../src/public/vocabulary.ts');
    const uid='test-duplicate';
    const pair=['Grit','grit'].map((text,i)=>({...word,text,date:10+i,note:'copy '+i,tags:['tag'+i]}));
    await db.addAll('collection',pair);
    await enableSync('app:'+uid,options);
    await mergeVocabulary([{...word,text:'grit',tags:['last']},{...word,text:'us'},{...word,text:'US'}]);
    let revision=0;
    const saved=[];
    const api={pull:async()=>[],apply:async changes=>changes.map(change=>{
        saved.push(change);
        return {...change,user_id:uid,revision:++revision};
    })};
    await syncRecords(api,uid,options,[]);
    const cards=await db.getAll('collection');
    assert.equal(cards.length,3);
    assert.equal(await pendingCount(options),0);
    const card=cards.find(v=>v.text.toLowerCase()==='grit');
    assert.ok(card.note.includes('copy 0') && card.note.includes('copy 1'));
    assert.deepEqual(card.tags.sort(),['last','tag0','tag1']);
    assert.equal(saved.find(c=>c.item_id===saved[0].item_id).payload.note,card.note);
});
test('只开原句时仍然排除云端带有禁用域名的记录', async()=>{
    const db=require('../src/public/sc-indexed-db.ts').default;
    const {enableSync,syncRecords}=require('../src/public/cloud/engine.ts');
    const uid='blocked',scope={...options,sentences:true};
    await enableSync('app:'+uid,scope);
    const full={...scope,pages:true};
    const rows=[
        {user_id:uid,kind:'word',item_id:await remoteKey('word',word.text),payload:projectWord(word,full),revision:1},
        {user_id:uid,kind:'history',item_id:await remoteKey('history',entry.id),payload:projectHistory(entry,full),revision:2}
    ];
    await syncRecords({pull:async kind=>rows.filter(r=>r.kind===kind),apply:async()=>{throw Error('unexpected upload');}},uid,scope,['example.org']);
    assert.deepEqual(await db.getAll('collection'),[]);
    assert.deepEqual(await db.getAll('lookup-history'),[]);
});
test('只改远端笔记时保留本机完整链接',()=>{
    const {localWord,localHistory}=require('../src/public/cloud/model.ts');
    const original={...origin,pageUrl:'https://example.org/article?a=5#bookmark'};
    const scope={...options,pages:true};
    const local={...word,origin:original};
    const cloud={...projectWord(local,scope),note:'mobile'};
    assert.equal(localWord(cloud,local).origin.pageUrl,original.pageUrl);
    const lookup={...entry,...original};
    assert.equal(localHistory(projectHistory(lookup,scope),lookup).pageUrl,original.pageUrl);
});

test('远端同词被排除时不挡住其他数据，移出排除列表后重新合并',async()=>{
    const db=require('../src/public/sc-indexed-db.ts').default;
    const {enableSync,syncRecords,pendingCount}=require('../src/public/cloud/engine.ts');
    const {recordLookup}=require('../src/public/lookup-history.ts');
    const uid='boundary',scope={...options,pages:true};
    await db.add('collection',{...word,origin:undefined,note:'allowed'});
    await recordLookup({...entry,pageUrl:'https://study.example/reading'});
    await enableSync('app:'+uid,scope);
    const existing={user_id:uid,kind:'word',revision:9,item_id:await remoteKey('word',word.text),
        payload:projectWord({...word,note:'blocked'},scope)};
    const sent=[];
    const api={pull:async (kind,cursor)=>kind==='word' && cursor<9?[existing]:[],
        apply:async changes=>changes.map(c=>{sent.push(c.kind);return {...c,user_id:uid,revision:20+sent.length};})};
    await syncRecords(api,uid,scope,['example.org']);
    assert.deepEqual(sent,['history']);
    assert.equal(await pendingCount(scope),0);
    assert.equal((await db.get('collection',word.text)).note,'allowed');
    await syncRecords(api,uid,scope,[]);
    const local=await db.get('collection',word.text);
    assert.ok(local.note.includes('allowed') && local.note.includes('blocked'));
    assert.deepEqual(sent,['history','word']);
});
test('只同步设置期间本机撤销的词不会删除初次拉取的远端词卡', async()=>{
    const db=require('../src/public/sc-indexed-db.ts').default;
    const {enableSync,syncRecords}=require('../src/public/cloud/engine.ts');
    const {upsertCollectedText,undoWord}=require('../src/public/lookup-history.ts');
    const uid='settings-only';
    await enableSync('app:'+uid,{...options,word:false,history:false});
    const saved=await upsertCollectedText(word.text,[]);
    await undoWord(word.text,saved.date);
    const row={user_id:uid,kind:'word',revision:5,item_id:await remoteKey('word',word.text),payload:projectWord(word,options)};
    await enableSync('app:'+uid,options);
    await syncRecords({pull:async kind=>kind==='word'?[row]:[],apply:async()=>{throw Error('Unexpected cloud delete');}},uid,options,[]);
    assert.equal((await db.get('collection',word.text)).note,word.note);
});

test('同步进度按已处理的本机队列计数，设置单列，失败的批次不会提前计入',async()=>{
    const db=require('../src/public/sc-indexed-db.ts').default;
    const {enableSync,syncRecords,pendingCount}=require('../src/public/cloud/engine.ts');
    await db.withTransaction(['collection','lookup-history'],'readwrite',tx=>{
        for (let i=0;i<4;i++) {tx.objectStore('collection').put({...word,text:'word-'+i});}
        for (let i=0;i<99;i++) {tx.objectStore('lookup-history').put({...entry,id:'query-'+i});}
    });
    await enableSync('app:one',options);
    let revision=0;
    const api={pull:async()=>[],apply:async batch=>{
        if (revision===68) {throw Error('NETWORK');}
        return batch.map(change=>({...change,user_id:'one',revision:++revision}));
    }};
    const counts=[];
    const report=({done,total})=>counts.push([done,total]);
    await assert.rejects(syncRecords(api,'one',options,[],report),/NETWORK/);
    assert.deepEqual(counts,[[0,103],[4,103],[68,103]]);
    assert.equal(await pendingCount(options),35);
    revision++;
    counts.length=0;
    await syncRecords(api,'one',options,[],report);
    assert.deepEqual(counts,[[0,35],[35,35]]);
});

test('批次在途时新增记录，已确认的进度和剩余队列都正确',async()=>{
    const {enableSync,syncRecords}=require('../src/public/cloud/engine.ts');
    const {upsertCollectedText}=require('../src/public/lookup-history.ts');
    await enableSync('app:one',options);
    await upsertCollectedText('first',[]);
    let revision=0;
    const api={pull:async()=>[],apply:async batch=>{
        if (!revision) {await upsertCollectedText('second',[]);}
        return batch.map(change=>({...change,user_id:'one',revision:++revision}));
    }};
    const counts=[];
    await syncRecords(api,'one',options,[],({done,total})=>counts.push([done,total]));
    assert.deepEqual(counts,[[0,1],[1,2],[2,2]]);
});

test('重置邮件只交给当前项目的 Auth，正文只含邮箱，禁重定向且不读取会话',async t=>{
    const original=global.fetch;t.after(()=>{global.fetch=original;});
    const config={url:'https://abcdefghijklmnopqrst.supabase.co',key:'sb_publishable_test0000000000000000'};
    let calls=0;
    global.fetch=async (url,opt)=>{
        calls++;
        assert.equal(url,config.url+'/auth/v1/recover');
        assert.equal(opt.method,'POST');
        assert.equal(opt.headers.apikey,config.key);
        assert.ok(!opt.headers.Authorization);
        assert.equal(opt.credentials,'omit');
        assert.equal(opt.redirect,'error');
        assert.deepEqual(JSON.parse(opt.body),{email:'learner@example.org'});
        return Response.json({access_token:'must-not-be-returned'});
    };
    assert.equal(await requestRecovery(config,'learner@example.org'),undefined);
    await assert.rejects(requestRecovery({...config,url:'https://evil.example'},'learner@example.org'),/CONFIG/);
    assert.equal(calls,1);
});

test('邮件配置、发送限制和未验证邮箱分别提示，不回显服务商的响应或地址',async t=>{
    const original=global.fetch;t.after(()=>{global.fetch=original;});
    const config={url:'https://abcdefghijklmnopqrst.supabase.co',key:'sb_publishable_test0000000000000000'};
    for(const [action,code,status,expected] of [
        ['recover','email_address_not_authorized',422,'MAIL_CONFIG'],
        ['signup','email_address_not_authorized',400,'MAIL_CONFIG'],
        ['signup','over_email_send_rate_limit',429,'LIMIT'],
        ['recover','unexpected_failure',500,'MAIL_FAILED'],
        ['login','email_not_confirmed',400,'UNCONFIRMED'],
        ['login','invalid_credentials',400,'LOGIN']
    ]) {
        global.fetch=async()=>Response.json({code,msg:'private@example.org'},{status});
        const email='learner@example.org';
        const call=action==='recover'?requestRecovery(config,email):authRequest(config,action,{email,password:'synthetic-password'});
        await assert.rejects(call,e=>e.message===expected);
    }
});

test('GitHub 登录绑定扩展回调和单次随机值，PKCE 校验串仅随换码请求发送',async t=>{
    const {githubLogin}=require('../src/public/cloud/client.ts');
    const service={url:'https://abcdefghijklmnopqrst.supabase.co',key:'sb_publishable_test0000000000000000'};
    const bridge='https://example.org/github.html', id='a'.repeat(32);
    const callback='https://'+id+'.chromiumapp.org/github';
    const code=crypto.randomUUID();
    const original=global.fetch;t.after(()=>{global.fetch=original;});
    let challenge,nonce,exchanges=0;
    const identity={
        getRedirectURL:path=>callback,
        launchWebAuthFlow:async ({url,interactive})=>{
            assert.equal(interactive,true);
            const start=new URL(url),params=start.searchParams;
            assert.equal(start.origin+start.pathname,service.url+'/auth/v1/authorize');
            assert.equal(params.get('provider'),'github');
            assert.equal(params.get('code_challenge_method'),'s256');
            assert.ok(!url.includes(service.key) && !url.includes('code_verifier'));
            challenge=params.get('code_challenge');
            const landing=new URL(params.get('redirect_to'));
            assert.equal(landing.origin+landing.pathname,bridge);
            assert.equal(landing.searchParams.get('extension'),id);
            nonce=landing.searchParams.get('nonce');
            assert.ok(nonce);
            return callback+'#'+new URLSearchParams({code,nonce});
        }
    };
    global.fetch=async(url,init)=>{
        exchanges++;
        assert.equal(url,service.url+'/auth/v1/token?grant_type=pkce');
        assert.equal(init.redirect,'error');
        const body=JSON.parse(init.body);
        assert.equal(body.auth_code,code);
        assert.equal(require('node:crypto').createHash('sha256').update(body.code_verifier).digest('base64url'),challenge);
        return Response.json({user:{id:'one',email:'test@example.org'},access_token:'access',refresh_token:'refresh',provider_token:'discarded',expires_in:3600});
    };
    const result=await githubLogin(service,bridge,identity);
    assert.equal(result.uid,'one');
    assert.ok(!JSON.stringify(result).includes('discarded'));
    for(const invalid of [
        callback+'#'+new URLSearchParams({code,nonce}),
        'https://example.org/github#code='+code,
        callback+'#access_token=ignored',
        callback+'#code='+code+'&nonce=wrong',
        undefined
    ]) {
        await assert.rejects(githubLogin(service,bridge,{...identity,launchWebAuthFlow:async()=>invalid}),/GITHUB/);
    }
    assert.equal(exchanges,1);
});

test('旧设备只更新笔记时保留同一次评分的间隔和提示，接受真正较新的旧版评分',()=>{
    const review={at:1000,due:2000,known:true,streak:0,grade:'hard',level:2,hinted:true};
    const base=projectWord({...word,review},options);
    const fromOlder={...base,note:'edited',review:{at:1000,due:2000,known:true,streak:0}};
    assert.deepEqual(mergeWord(base,base,fromOlder),{...base,note:'edited'});
    const later={...fromOlder,review:{...fromOlder.review,at:1500,due:3000}};
    assert.deepEqual(mergeWord(base,base,later),later);
});
