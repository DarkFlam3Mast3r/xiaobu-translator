import { useEffect, useRef } from 'react';
import type { Translation } from '../../types';
import type { LookupContext } from '../lookup-history';
import { cleanAddress, mayRecord, pageOrigin, readPrivacy, type OriginInfo } from '../lookup-policy';
import { sendRecordLookup } from '../send';

let currentOrigin: Promise<OriginInfo | null> = Promise.resolve(null);
export const getActiveOrigin = () => currentOrigin;
let commit: (() => void) | undefined;
let editing = 0;
export const markEdit = () => { editing++; };
export const confirmEdit = () => commit?.();

export async function captureOrigin(context: LookupContext, text: string, forwarded?: OriginInfo): Promise<OriginInfo | null> {
    if (chrome.extension?.inIncognitoContext || forwarded?.denied) { return null; }
    const settings = await readPrivacy();
    let info: OriginInfo = forwarded ?? {};
    if (!forwarded && context === 'page') { info = pageOrigin(text, settings.lookupKeepSentence); }
    if (context === 'popup') {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || tab.incognito) { return null; }
        info = { pageUrl: tab.url, pageTitle: tab.title };
    }
    if (!mayRecord(settings, info.pageUrl) || (info.epoch !== undefined && info.epoch !== settings.lookupEpoch)) { return null; }
    const pageUrl = cleanAddress(info.pageUrl, settings.lookupShortUrl);
    return { pageUrl, pageTitle: pageUrl ? info.pageTitle : undefined, epoch: settings.lookupEpoch,
        sentence: settings.lookupKeepSentence ? info.sentence : undefined, createdAt: forwarded?.createdAt ?? Date.now() };
}

type PendingLookup = {
    sequence: number; id: string; createdAt: number; edit: number; sent: boolean;
    page: Promise<OriginInfo | null>;
};
const useLookupCapture = (sequence: number, text: string, translations: Translation[], context: LookupContext,
    preview = false, forwarded?: OriginInfo) => {
    const lookup = useRef<PendingLookup | null>(null);
    useEffect(() => {
        if (!sequence || !text.trim()) { return; }
        if (lookup.current?.sequence !== sequence) {
            const random = crypto.getRandomValues(new Uint32Array(4));
            currentOrigin = captureOrigin(context, text, forwarded).catch(() => null);
            lookup.current = { sequence, id: Array.from(random, v => v.toString(16).padStart(8,'0')).join(''),
                createdAt: forwarded?.createdAt ?? Date.now(), page: currentOrigin, edit: editing, sent: false };
        }
        const pending = lookup.current;
        if (pending.sent) { return; }
        // Prefer the first configured successful provider regardless of response order.
        const winner = translations.find(t => t.translateRequest.status !== 'error' &&
            (t.translateRequest.status !== 'finished' || t.translateRequest.result.result.some(v => v.trim())));
        if (winner?.translateRequest.status !== 'finished') { return; }
        const { result } = winner.translateRequest;
        const save = () => {
            if (pending.sent || (preview && pending.edit !== editing)) { return; }
            pending.sent = true;
            void pending.page.then(async page => {
                if (!page) { return; }
                const response = await sendRecordLookup({ ...page, id: pending.id, createdAt: pending.createdAt,
                    context, text, source: winner.source, result });
                if ('code' in response) { console.warn('Lookup history could not be saved.'); }
            }).catch(() => console.warn('Lookup history could not be saved.'));
        };
        if (!preview) { save(); return; }
        commit = save;
        const timer = window.setTimeout(save, 1450);
        window.addEventListener('pagehide', save);
        return () => { clearTimeout(timer); window.removeEventListener('pagehide', save); if (commit === save) { commit = undefined; } };
    }, [sequence, text, translations, context, preview, forwarded]);
};
export default useLookupCapture;
