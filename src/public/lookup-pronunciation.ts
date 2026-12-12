import { createTranslationCache } from './translation-cache';

export const createPronunciationLookup = (loadShard: (initial: string) => Promise<string>) => {
    const shards = createTranslationCache<string>(26);
    const loading = new Map<string, Promise<string>>();

    return async (text: string, from: string, phonetic?: string): Promise<string | undefined> => {
        const provided = phonetic?.trim();
        if (provided) { return provided; }

        const word = text.trim().toLowerCase().replaceAll('’', "'");
        if (!/^en(?:[-_]|$)/i.test(from) || !/^[a-z][a-z'-]*$/.test(word)) { return undefined; }
        const initial = word[0];
        let pending = loading.get(initial);
        const cached = shards.get(initial);
        if (cached) { pending = Promise.resolve(cached); }
        if (!pending) {
            pending = loadShard(initial).then(data => '\n' + data + '\n');
            pending = pending.then(data => { shards.set(initial, data); return data; }).finally(() => loading.delete(initial));
            loading.set(initial, pending);
        }
        const data = await pending;
        const needle = '\n' + word + '\t';
        const match = data.indexOf(needle);
        if (match < 0) { return undefined; }
        const start = match + needle.length;
        return data.slice(start, data.indexOf('\n', start));
    };
};

export const lookupPronunciation = createPronunciationLookup(async initial => {
    const url = chrome.runtime.getURL('pronunciation/en-' + initial + '.tsv.gz');
    const response = await fetch(url);
    if (!response.ok || !response.body) { throw new Error('Local pronunciation dictionary is unavailable'); }
    return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text();
});
