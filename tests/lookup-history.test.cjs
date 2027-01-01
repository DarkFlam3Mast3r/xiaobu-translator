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

const db = require('../src/public/sc-indexed-db.ts').default;
const loadSource = name => {
    const file = path.resolve(__dirname, '../src/public', `${name}.ts`);
    assert.ok(fs.existsSync(file), `${name} 实现尚未添加`);
    return require(file);
};

const result = (text, translated) => ({ text, result: [translated], from: 'en', to: 'zh-CN' });
const makeRecord = (id, text, time, title, url, translated = '有韧性的') => ({
    id, text, createdAt: time, context: 'page', pageUrl: url, pageTitle: title,
    source: 'google.com', result: result(text, translated)
});

test('保留 v3 的收藏、标签和笔记，并能写入查询记录', async () => {
    const previous = await new Promise((resolve, reject) => {
        const request = indexedDB.open('ScTranslator', 3);
        request.onupgradeneeded = () => {
            request.result.createObjectStore('collection', { keyPath: 'text' }).put({
                text: 'resilient', date: 9, translations: [], tags: ['阅读'], note: '旧笔记'
            });
            const cache = request.result.createObjectStore('page-translation-cache', { keyPath: 'query' });
            cache.createIndex('date', 'date');
            cache.createIndex('key', 'key');
            request.result.createObjectStore('page-translation-rule', { keyPath: 'id', autoIncrement: true });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    previous.close();

    const { recordLookup, queryLookups } = loadSource('lookup-history');
    await recordLookup(makeRecord('upgrade', 'resilient', 10, '阅读', 'https://reading.example/a'));
    assert.equal((await queryLookups()).entries[0].id, 'upgrade');
    assert.deepEqual(await db.get('collection', 'resilient'), {
        text: 'resilient', date: 9, translations: [], tags: ['阅读'], note: '旧笔记'
    });
});

test('多个翻译源的重复写入只记一次，之后跨网页再次查询继续计数', async () => {
    const { recordLookup, lookupCounts } = loadSource('lookup-history');
    const first = makeRecord('dup-a', 'adapt', 20, '网页甲', 'https://reading.example/a', '适应');
    assert.deepEqual(await Promise.all([recordLookup(first), recordLookup({ ...first, source: 'bing.com' })]), [true, false]);
    await recordLookup(makeRecord('dup-b', 'adapt', 30, '网页乙', 'https://reading.example/b', '适应'));
    assert.deepEqual((await lookupCounts(['adapt'], 25)).get('adapt'), { total: 2, recent: 1 });
});

test('同毫秒记录分页不会漏项，网站和译文筛选在数据库读数时生效', async () => {
    const { recordLookup, queryLookups, listLookupSites } = loadSource('lookup-history');
    await Promise.all([
        recordLookup(makeRecord('filter-a', 'focus', 100, '网页甲', 'https://journal.example/one', '专注')),
        recordLookup(makeRecord('filter-b', 'concentrate', 100, '网页乙', 'https://journal.example/two', '专注')),
        recordLookup(makeRecord('filter-c', 'focus', 101, '网页丙', 'https://reading.example/a', '专注'))
    ]);
    const filters = { site: 'journal.example', search: '专注', limit: 1 };
    const first = await queryLookups(filters);
    assert.deepEqual(first.entries.map(entry => entry.id), ['filter-b']);
    assert.ok(first.next);
    const second = await queryLookups({ ...filters, before: first.next });
    assert.deepEqual(second.entries.map(entry => entry.id), ['filter-a']);
    assert.equal(second.next, null);
    assert.deepEqual(await listLookupSites(), ['journal.example', 'reading.example']);
});

test('从记录收藏可重复执行，清除查询记录仍保留词卡', async () => {
    const { recordLookup, saveLookupToCollection, clearLookupHistory, queryLookups, lookupCounts } = loadSource('lookup-history');
    await recordLookup(makeRecord('save-a', 'luminous', 40, '网页甲', 'https://reading.example/a', '发光的'));
    await Promise.all([saveLookupToCollection('save-a'), saveLookupToCollection('save-a')]);
    const word = await db.get('collection', 'luminous');
    assert.equal(word.text, 'luminous');
    assert.equal(word.translations.length, 1);
    assert.deepEqual(word.translations[0].translateRequest.result.result, ['发光的']);
    await clearLookupHistory();
    assert.equal((await queryLookups()).entries.length, 0);
    assert.deepEqual((await lookupCounts(['luminous'], 0)).get('luminous'), { total: 0, recent: 0 });
    assert.deepEqual(await db.get('collection', 'luminous'), word);
});

test('缓存命中后保留热点，淘汰最久未访问的结果', () => {
    const { createTranslationCache, translationCacheKey } = loadSource('translation-cache');
    const cache = createTranslationCache(2);
    cache.set('first', 'a');
    cache.set('second', 'b');
    assert.equal(cache.get('first'), 'a');
    cache.set('third', 'c');
    assert.equal(cache.get('second'), undefined);
    assert.equal(cache.get('first'), 'a');
    assert.equal(cache.get('third'), 'c');
    assert.notEqual(translationCacheKey('a&b', 'c', 'en', 'zh'), translationCacheKey('a', 'b&c', 'en', 'zh'));
});

test('旧查询的英文单词按需补全音标，翻译源给出的音标优先', async () => {
    const { createPronunciationLookup } = loadSource('lookup-pronunciation');
    const { gunzipSync } = require('node:zlib');
    const reads = [];
    const lookup = createPronunciationLookup(async initial => {
        reads.push(initial);
        return gunzipSync(fs.readFileSync(path.resolve(__dirname, '../public/pronunciation', 'en-' + initial + '.tsv.gz'))).toString('utf8');
    });

    assert.equal(await lookup('read', 'en', ' /riːd/ '), '/riːd/');
    const [grit, persevering, repeated] = await Promise.all([
        lookup('Grit', 'en'), lookup('persevering', 'en-US'), lookup('grit', 'en')
    ]);
    assert.match(grit, /ɪt/);
    assert.match(persevering, /ɹ/);
    assert.equal(grit, repeated);
    assert.deepEqual(reads.sort(), ['g', 'p']);
    assert.equal(await lookup('an English phrase', 'en'), undefined);
    assert.equal(await lookup('Grit', 'fr'), undefined);
});

test('独立编辑不覆盖标签、笔记，导入冲突保留本地修改，删除后不复活', async () => {
    const { mergeVocabulary, patchWord } = loadSource('vocabulary');
    const word = { text:'oasis', date:42, translations:[] };
    await db.add('collection', word);
    await Promise.all([patchWord('oasis', { tag:'books' }), patchWord('oasis', { note:'read', previousNote:undefined })]);
    const updated = await db.get('collection','oasis');
    assert.deepEqual(updated.tags,['books']);
    assert.equal(updated.note,'read');
    await assert.rejects(patchWord('oasis', {note:'stale', previousNote:undefined}),/CONFLICT/);
    const old = { ...word, date:1, tags:['travel'], note:'older' };
    await mergeVocabulary([old,old]);
    const saved = await db.get('collection','oasis');
    assert.deepEqual(saved.tags, ['books','travel']);
    assert.equal(saved.note,'read');
    assert.equal(saved.date,42);
    await db.delete('collection','oasis');
    await assert.rejects(patchWord('oasis',{tag:'gone'}),/MISSING/);
});

test('大小写合并普通英文词，保留缩写，近期次数和天数分开',async()=>{
    const { activityFor, wordKey } = loadSource('vocabulary');
    const { recordLookup, clearLookupHistory, queryLookups }=loadSource('lookup-history');
    await clearLookupHistory();
    assert.equal(wordKey('Grit'), wordKey('grit'));
    assert.notEqual(wordKey('US'), wordKey('us'));
    const now=Date.now();
    for (const [n,text] of ['Grit','grit','grit'].entries()) {
        await recordLookup(makeRecord('days'+n,text,now-(n===0?86400000:0),'source','https://example.org'));
    }
    const stat=(await activityFor(['grit'])).get('grit');
    assert.equal(stat.total,3);
    assert.equal(stat.days,2);
    assert.equal((await queryLookups({ text:'grit',limit:2 })).entries.length,2);
    assert.equal((await queryLookups({ text:'grit' })).entries.length,3);
});

test('导出白名单和旧同步数据都隔离密钥及设备隐私设置',()=>{
    const { portableSettings }=loadSource('portable-settings');
    const settings=portableSettings({enabledThirdPartyServices:[{key:'sensitive'}], lookupHistoryEnabled:true,
        customTranslateSourceList:[{url:'https://example.org/?key=sensitive'}],audioVolume:65, other:'sensitive'});
    assert.deepEqual(settings,{audioVolume:65});
});

test('暂停、排除网站、精简网址及句子边界',()=>{
    const { mayRecord, excerpt, cleanAddress }=loadSource('lookup-policy');
    const url='https://news.example.org/a?id=5&utm_source=feed#top';
    assert.equal(mayRecord({lookupHistoryEnabled:false},url),false);
    assert.equal(mayRecord({lookupExcludedSites:['example.org']},url),false);
    assert.equal(mayRecord({lookupExcludedSites:['example.org']},'https://notexample.org/'),true);
    assert.equal(cleanAddress(url,true),'https://news.example.org/a');
    assert.equal(excerpt('Read first. A little grit goes far. Last one.', 'grit',21),'A little grit goes far.');
});

test('同一首字母并发读取不会因缓存驱逐而重复，失败后能重试',async()=>{
    const {createPronunciationLookup}=loadSource('lookup-pronunciation');
    let calls=0;
    const lookup=createPronunciationLookup(async k=>{calls++;return k+'\t/x/';});
    await Promise.all([...('abcdefghijklmnop'.repeat(2))].map(k=>lookup(k,'en')));
    assert.equal(calls,16);
    let n=0;
    const flaky=createPronunciationLookup(async()=>{if(!n++)throw Error('fail');return 'grit\t/x/';});
    await assert.rejects(flaky('grit','en'));
    assert.equal(await flaky('grit','en'),'/x/');
});

test('复习按本地日期升档，忘记后十分钟再练，长期间隔封顶六十天', () => {
    const { schedule } = loadSource('study');
    const word = { text:'review', translations:[], date:0 };
    let now = new Date(2026, 11, 30, 22, 40).getTime();
    for (const days of [1,3,7,14,30,60,60]) {
        const expected = new Date(now);
        expected.setDate(expected.getDate() + days);
        expected.setHours(0,0,0,0);
        word.review = schedule(word.review,'good',now);
        assert.equal(word.review.due,expected.getTime());
        now = word.review.due;
    }
    const next = schedule(word.review,'again',now);
    assert.equal(next.streak,0);
    assert.equal(next.due,now+600000);
});

test('Google 整页翻译复用后台通道，保持换行和各节点位置，拒绝错位译文', async t => {
    const oldChrome = global.chrome;
    t.after(() => { if (oldChrome) { global.chrome = oldChrome; } else { delete global.chrome; } });
    const sent = [];
    let response = {translation:{from:'en',result:['适应','再次','继续阅读']}};
    global.chrome = {runtime:{sendMessage(message, callback) { sent.push(message); callback(response); }}};
    const {translate} = loadSource('web-page-translate/google/translate');
    const page = {paragraphs:[[' adapt ', '\n', 'again'], ['keep reading']],keys:['a','b'],targetLanguage:'zh-CN'};
    const rows = await translate(page,'google.com');
    assert.equal(sent.length,1);
    assert.equal(sent[0].type,'SCTS_TRANSLATE');
    assert.deepEqual(sent[0].payload,{text:'adapt\nagain\nkeep reading',source:'google.com',from:'auto',to:'zh-CN'});
    assert.deepEqual(rows.map(r=>r.translations),[[' 适应 ','\n','再次'],['继续阅读']]);
    response = {translation:{from:'en',result:['错位']}};
    await assert.rejects(translate(page,'google.com'),{code:'RESULT_ERROR'});
    response = {code:'LOCAL_ONLY'};
    await assert.rejects(translate(page,'google.com'),{code:'LOCAL_ONLY'});
    assert.deepEqual(await translate({paragraphs:[],keys:[],targetLanguage:'zh-CN'},'google.com'),[]);
    assert.equal(sent.length,3);
});

test('音标逐个配对、按顺序去重，保留不同重音和词尾', () => {
    const { splitPronunciations, toPhonemes } = loadSource('pronunciations');
    const ipa = '/ɑɹˈtɪkjəˌɫeɪt/, /ɑɹˈtɪkjəɫət/';
    assert.deepEqual(splitPronunciations(ipa + '， /ɑɹˈtɪkjəˌɫeɪt/'), ['/ɑɹˈtɪkjəˌɫeɪt/', '/ɑɹˈtɪkjəɫət/']);
    assert.deepEqual(splitPronunciations(' /ˈɹɛd/ , [ˈɹɛd] '), ['/ˈɹɛd/']);
    assert.deepEqual(splitPronunciations(' /ˈɹɛd/ /ˈɹid/ '), ['/ˈɹɛd/', '/ˈɹid/']);
    assert.deepEqual(splitPronunciations('[ˈɹɛd] [ˈɹid]'), ['[ˈɹɛd]', '[ˈɹid]']);
    assert.deepEqual(splitPronunciations(''), []);
    assert.deepEqual(splitPronunciations('ˈhɛloʊ wɝɫd'), ['ˈhɛloʊ wɝɫd']);
    assert.equal(toPhonemes('/ɑɹˈtɪkjəˌɫeɪt/'), "A:r'tIkj@,leIt");
    assert.equal(toPhonemes('/ɑɹˈtɪkjəɫət/'), "A:r'tIkj@l@t");
    assert.equal(toPhonemes('[[bad]]'), undefined);
    assert.equal(toPhonemes('/ˈhɛ] [loʊ/'), undefined);
    assert.equal(toPhonemes('a'.repeat(2000)), undefined);
});

test('本地英语词典中所有多音词都能映射到不同的发音指令', () => {
    const { splitPronunciations, toPhonemes } = loadSource('pronunciations');
    const folder = path.join(__dirname, '../public/pronunciation');
    let words = 0;
    for (const file of fs.readdirSync(folder).filter(f => f.endsWith('.tsv.gz'))) {
        const data = require('node:zlib').gunzipSync(fs.readFileSync(path.join(folder,file))).toString();
        for (const line of data.split('\n')) {
            if (!line.includes(',')) { continue; }
            const [word, ipa] = line.split('\t');
            const variants = splitPronunciations(ipa);
            if (variants.length < 2) { continue; }
            const commands = variants.map(toPhonemes);
            assert.ok(commands.every(Boolean), word + ' ' + ipa);
            assert.equal(new Set(commands).size, variants.length, word + ' ' + ipa);
            words++;
        }
    }
    assert.ok(words > 8000);
});

test('离线朗读生成有声 WAV，articulate 和 read 的两种词尾或元音互不串音', async () => {
    const { pronounce } = loadSource('synthesize-ipa');
    for (const variants of [['/ɑɹˈtɪkjəˌɫeɪt/', '/ɑɹˈtɪkjəɫət/'], ['/ˈɹɛd/', '/ˈɹid/']]) {
        const samples = [];
        for (const ipa of variants) {
            const uri = await pronounce(ipa);
            const wav = Buffer.from(uri.split(',')[1], 'base64');
            assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
            assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
            const pcm = new Int16Array(wav.buffer, wav.byteOffset+44, (wav.length-44)/2);
            assert.ok(pcm.filter(s => Math.abs(s)>500).length > 500);
            samples.push(wav);
        }
        assert.notDeepEqual(samples[0], samples[1]);
    }
    await assert.rejects(pronounce('[[bad]]'));
});

test('提示、跨午夜、同日第二次遗忘以及试排均按实际作答时间计算',()=>{
    const {schedule,preview,restoreReview,fresh,localDay,answered,cleanReview}=loadSource('study');
    const now=new Date(2026,11,31,23,57).getTime();
    const old={at:now-8*86400000,known:true,streak:2,due:now-5*86400000};
    const hinted=schedule(old,'hard',now,true);
    assert.equal(hinted.level,1);
    assert.equal(hinted.streak,0);
    assert.equal(hinted.due,localDay(now,1));
    assert.equal(schedule(hinted,'good',hinted.due).due,localDay(hinted.due,3));
    assert.throws(()=>schedule(old,'good',now,true),/HINT/);
    const plan=preview(old,'good',now);
    assert.deepEqual(plan.map(v=>v.due),[7,21,51].map(d=>localDay(now,d)));
    assert.equal(old.streak,2);
    const missed=schedule(old,'again',now);
    assert.equal(missed.due,now+600000);
    const next=schedule(missed,'again',missed.due);
    assert.equal(next.due,now+1200000,'new day gets a new retry');
    const stop=schedule(next,'again',next.due);
    assert.equal(stop.due,localDay(now,2));
    const undo=restoreReview(next,stop,next.due);
    assert.ok(undo.at>stop.at);
    assert.equal(answered(undo),next.at);
    assert.equal(schedule(undo,'again',undo.at+10).due,stop.due);
    const freshAgain=restoreReview(undefined,hinted,now+100);
    assert.equal(fresh(freshAgain),true);
    assert.equal(schedule(freshAgain,'again',now+200).due,now+600200);
    assert.deepEqual(cleanReview({...old,level:153,grade:'fake',secret:'test'}),old);
    assert.equal(cleanReview({...old,due:NaN}),undefined);
    assert.equal(schedule({...old,streak:12},'good',now).due,localDay(now,60));
});

test('复习队列优先错词、逾期、跨天查询，保留本周边界与候选词大小写',()=>{
    const {studyPlan,repeatedCandidates}=loadSource('vocabulary');
    const {localDay}=loadSource('study');
    const now=new Date(2027,0,10,9).getTime();
    const w=(text,due,known=true)=>({text,date:1,translations:[],review:due===undefined?undefined:{at:1,due,known,streak:1}});
    const counts=new Map([['adapt',{days:6,recent:7}],['rare',{days:1,recent:22}],['idea',{days:4,recent:6}]]);
    const words=[w('new'),w('rare',now),w('Adapt',now),w('late',localDay(now,-2)),w('again',now,false),
        w('ten',now+600000),w('tomorrow',localDay(now,1)),w('week',localDay(now,7)),w('beyond',localDay(now,8))];
    const plan=studyPlan(words,counts,now);
    assert.deepEqual(plan.queue.map(x=>x.text),['again','late','Adapt','rare','new']);
    assert.equal(plan.earliest,now+600000);
    assert.deepEqual(plan.days.map(d=>d.length),[1,0,0,0,0,0,1]);
    assert.deepEqual(repeatedCandidates(words,counts).map(x=>x.text),['idea']);
    const all=studyPlan([...words,...Array.from({length:27},(_,i)=>w('new'+i))],counts,now);
    assert.equal(all.queue.length,10);
    assert.equal(all.total,32);
    assert.equal(studyPlan(words,counts,now+600000).total,6);
});

test('相同词卡并发评分只接受一次，撤销保留新标签与笔记并拒绝过期版本',async()=>{
    const {writeReview,patchWord}=loadSource('vocabulary');
    const {schedule,restoreReview,fresh}=loadSource('study');
    const word={text:'study-race',date:500,translations:[]};
    await db.add('collection',word);
    const now=Date.now();
    const grades=await Promise.allSettled(['good','again'].map(g=>writeReview(word,schedule(undefined,g,now))));
    assert.equal(grades.filter(x=>x.status==='fulfilled').length,1);
    const saved=await db.get('collection',word.text);
    await patchWord(word.text,{tag:'after'});
    await patchWord(word.text,{note:'kept',previousNote:undefined});
    const restored=await writeReview(saved,restoreReview(word.review,saved.review,now+100));
    assert.equal(restored.note,'kept');
    assert.deepEqual(restored.tags,['after']);
    assert.ok(fresh(restored.review));
    await assert.rejects(writeReview(saved,restoreReview(undefined,saved.review,now+200)),/CONFLICT/);
    await db.delete('collection',word.text);
    await assert.rejects(writeReview(restored,schedule(restored.review,'hard',now+300)),/CONFLICT/);
});

test('英语语音只接受单个有效读音，保留重音和元音长短', () => {
    const {wordTokens}=loadSource('english-voice');
    assert.deepEqual(wordTokens('/ˈɹid/'),[0,123,156,51,158,46,16,4,0]);
    assert.deepEqual(wordTokens('/ˈɹɛd/'),[0,123,156,86,46,16,4,0]);
    assert.deepEqual(wordTokens('ɹˈiːd'),wordTokens('/ˈɹid/'));
    assert.notDeepEqual(wordTokens('ˈɹɛkɝd'),wordTokens('ɹɪˈkɔɹd'));
    assert.notDeepEqual(wordTokens('ˈhɛloʊ'),wordTokens('hɛˈloʊ'));
    for(const sample of [undefined,'','[[bad]]','ˈhɛloʊ hi','ˈhɛloʊ, hi','i'.repeat(200),'xyz']){
        assert.equal(wordTokens(sample),undefined);
    }
});

test('离线模型能区分英语词典全部多音词，六个无元音拟声词保留旧版回退',()=>{
    const {wordTokens}=loadSource('english-voice');
    const {splitPronunciations}=loadSource('pronunciations');
    const folder = path.join(__dirname,'../public/pronunciation');
    const fallback=[];
    let count=0;
    for(const file of fs.readdirSync(folder).filter(f=>f.endsWith('.tsv.gz'))){
        const data=require('node:zlib').gunzipSync(fs.readFileSync(path.join(folder,file))).toString();
        for(const row of data.trim().split('\n')){
            const [word,ipa]=row.split('\t');
            const tokens=splitPronunciations(ipa).map(reading=>wordTokens(reading)?.join(','));
            count+=tokens.length;
            if(tokens.some(t=>!t)){fallback.push(word);}
            assert.equal(new Set(tokens).size,tokens.length,word);
        }
    }
    assert.ok(count>130000);
    assert.deepEqual(fallback.sort(),['hm','hmm','hmmm','mm','sh','shh']);
});
