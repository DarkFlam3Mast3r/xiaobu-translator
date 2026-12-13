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

test('复习按本地日期升档，忘记后十分钟再练，长期间隔封顶三十天', () => {
    const { reviewResult } = loadSource('vocabulary');
    const word = { text:'review', translations:[], date:0 };
    let now = new Date(2026, 11, 30, 22, 40).getTime();
    for (const days of [1,3,7,14,30,30]) {
        const expected = new Date(now);
        expected.setDate(expected.getDate() + days);
        expected.setHours(0,0,0,0);
        word.review = reviewResult(word,true,now);
        assert.equal(word.review.due,expected.getTime());
        now = word.review.due;
    }
    const next = reviewResult(word,false,now);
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
