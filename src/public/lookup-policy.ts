export const privacyDefaults = {
    lookupHistoryEnabled: true,
    lookupExcludedSites: [] as string[],
    lookupKeepSentence: false,
    lookupShortUrl: false,
    lookupEpoch: '',
    localSpeechOnly: false,
    localTranslationOnly: false
};
export type Privacy = Partial<typeof privacyDefaults>;
export type OriginInfo = {
    pageTitle?: string; pageUrl?: string; sentence?: string; denied?: boolean; epoch?: string; createdAt?: number;
};
export const readPrivacy = async () => ({ ...privacyDefaults, ...await chrome.storage.local.get(privacyDefaults) });

export const mayRecord = (policy: Privacy, address?: string) => {
    if (policy.lookupHistoryEnabled === false) { return false; }
    if (!address) { return true; }
    try {
        const host = new URL(address).hostname.toLowerCase().replace(/\.$/, '');
        return !policy.lookupExcludedSites?.some(site => site && (host === site || host.endsWith('.' + site)));
    } catch { return false; }
};

export const cleanAddress = (address?: string, shorten = false) => {
    if (!address) { return undefined; }
    try {
        const url = new URL(address);
        if (!['https:', 'http:'].includes(url.protocol)) { return undefined; }
        url.username = url.password = '';
        if (shorten) { url.hash = url.search = ''; }
        return url.href;
    } catch { return undefined; }
};

export const excerpt = (paragraph: string, word: string, offset: number) => {
    if (!word.trim() || word.length > 180 || offset < 0) { return undefined; }
    const left = paragraph.slice(Math.max(0, offset - 180), offset).split(/[.!?。！？\n]/).pop() ?? '';
    const right = paragraph.slice(offset + word.length, offset + word.length + 180).match(/^[^.!?。！？\n]*[.!?。！？]?/)?.[0] ?? '';
    const sentence = (left + word + right).trim().replace(/\s+/g, ' ');
    return sentence === word ? undefined : sentence;
};

export function pageOrigin(text: string, capture: boolean): OriginInfo {
    const origin: OriginInfo = { pageTitle: document.title, pageUrl: location.href };
    if (location.protocol === 'chrome-extension:' && location.pathname.endsWith('/pdf-viewer/web/viewer.html')) {
        origin.pageUrl = new URL(location.href).searchParams.get('file') ?? undefined;
    }
    const selection = capture && window.getSelection();
    if (selection && selection.rangeCount && selection.toString().trim() === text.trim()) {
        const range = selection.getRangeAt(0);
        const node = range.startContainer;
        if (node === range.endContainer && node.nodeType === Node.TEXT_NODE &&
            !node.parentElement?.closest('input,textarea,[contenteditable]')) {
            const offset = (node.textContent ?? '').indexOf(text.trim(), range.startOffset);
            origin.sentence = excerpt(node.textContent ?? '', text.trim(), offset);
        }
    }
    return origin;
}

export const returnLink = (url?: string, text?: string) => {
    const safe = cleanAddress(url);
    if (!safe || !text) { return safe; }
    const anchor = safe.split(':~:')[0];
    return anchor + (anchor.includes('#') ? '' : '#') + ':~:text=' + encodeURIComponent(text).replace(/-/g, '%2D');
};
