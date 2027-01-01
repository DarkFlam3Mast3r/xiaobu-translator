// Keep expensive inference off the extension service worker and the reader's page.
// The pending list is bounded, so rapidly switching words cannot build up a long queue.
let engine, current, expiry, deadline;
const cache = new Map();
const queue = new Map();

function release() {
    clearTimeout(deadline);
    engine?.terminate();
    engine = undefined;
    current = undefined;
    for (const {listeners} of queue.values()) {
        for (const respond of listeners) { respond(null); }
    }
    queue.clear();
}

function next() {
    clearTimeout(expiry);
    if (current) { return; }
    if (!queue.size) {
        expiry = setTimeout(() => {
            release();
            cache.clear();
            window.close();
        }, 60000);
        return;
    }
    if (!engine) {
        engine = new Worker('speak.mjs', {type:'module'});
        engine.onerror = () => { release(); next(); };
        engine.onmessage = ({data}) => {
            clearTimeout(deadline);
            const job = queue.get(current);
            if (!job) { return; }
            if (data) {
                if (cache.size >= 24) { cache.delete(cache.keys().next().value); }
                cache.set(current, data);
            }
            queue.delete(current);
            current = undefined;
            for (const respond of job.listeners) { respond(data); }
            next();
        };
    }
    current = queue.keys().next().value;
    deadline = setTimeout(() => { release(); next(); }, 10000);
    engine.postMessage(queue.get(current).request);
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== 'XB_RENDER_WORD' || sender.id !== chrome.runtime.id || sender.tab ||
        !sender.url?.startsWith(location.origin+'/') ||
        !/^\/background-\d+\.\d+\.\d+\.js$/.test(new URL(sender.url).pathname)) { return; }
    const {ids,voice,speed}=message;
    const key=JSON.stringify([ids,voice,speed]);
    if (cache.has(key)) {
        respond(cache.get(key));
        next();
        return false;
    }
    if (queue.has(key)) {
        queue.get(key).listeners.push(respond);
        return true;
    }
    if (queue.size >= 3) {
        const oldest = [...queue.keys()][1];
        for (const listener of queue.get(oldest).listeners) { listener(null); }
        queue.delete(oldest);
    }
    queue.set(key, {request:{ids,voice,speed},listeners:[respond]});
    next();
    return true;
});
