import { speakWord } from './voice';
import { lookupPronunciation } from '../../public/lookup-pronunciation';
import { activityFor, findWord, patchWord, wordKey } from '../../public/vocabulary';
import { cleanAddress, mayRecord, readPrivacy } from '../../public/lookup-policy';
import { getMessage } from '../../public/i18n';
import * as types from '../../constants/chromeSendMessageTypes';
import { translate, audio, detect } from '../../public/request';
import { createSeparateWindow } from './separate-window';
import { syncSettingsToOtherBrowsers } from './sync';
import scIndexedDB, { DB_STORE_COLLECTION } from '../../public/sc-indexed-db';
import {
    AudioResponse,
    ChromeRuntimeMessage,
    DetectResponse,
    GetAllCollectedTextResponse,
    GetCacheResponse,
    GetCollectedByTextResponse,
    GetSelectorsResponse,
    IsCollectResponse,
    TranslateResponse
} from '../../public/send';
import { addCache, getCache } from './page-translation-cache';
import { getSpecifySelectors } from './page-translation-rule';
import scOptions from '../../public/sc-options';
import { undoWord, recordLookup, upsertCollectedText } from '../../public/lookup-history';

const active = new Map<string, Promise<TranslateResponse>>();

type TypedSendResponse = (
    response: TranslateResponse | AudioResponse | DetectResponse | IsCollectResponse | GetCacheResponse | GetSelectorsResponse | GetAllCollectedTextResponse | GetCollectedByTextResponse | { recorded: boolean } | { saved: boolean }
) => void;

chrome.runtime.onMessage.addListener((message: ChromeRuntimeMessage, sender, sendResponse: TypedSendResponse) => {
    switch (message?.type) {
        case types.SCTS_RECORD_LOOKUP: {
            if (sender.id !== chrome.runtime.id || sender.tab?.incognito) {
                sendResponse({ recorded: false });
                return false;
            }
            readPrivacy().then(policy => {
                const data = message.payload;
                if (!mayRecord(policy, data.pageUrl) || policy.lookupEpoch !== data.epoch) { return false; }
                return recordLookup({ ...data, pageUrl: cleanAddress(data.pageUrl, policy.lookupShortUrl),
                    sentence: policy.lookupKeepSentence ? data.sentence : undefined });
            })
                .then(recorded => sendResponse({ recorded }))
                .catch(() => sendResponse({ code: 'LOOKUP_WRITE_FAILED' }));
            return true;
        }
        case types.SCTS_TRANSLATE: {
            scOptions.get(['useDotCn','preferredLanguage','secondPreferredLanguage','localTranslationOnly'])
                .then(({useDotCn,localTranslationOnly,...preferred}) => {
                    if (localTranslationOnly) { return {code:getMessage('xbLocalOnly')}; }
                    const params = { ...message.payload, com:!useDotCn, ...preferred };
                    const key = JSON.stringify([sender.documentId, params]);
                    const request = active.get(key) ?? translate(params).finally(() => active.delete(key));
                    active.set(key, request);
                    return request;
                }).then(sendResponse).catch(()=>sendResponse({code:'TRANSLATE_FAILED'}));

            return true;
        }
        case types.XB_WORD_AUDIO: {
            if (sender.id !== chrome.runtime.id) { return false; }
            speakWord(message.payload).then(sendResponse).catch(()=>sendResponse({code:'WORD_VOICE_UNAVAILABLE'}));
            return true;
        }
        case types.SCTS_AUDIO: {
            const { ipa } = message.payload;
            if (ipa !== undefined) {
                // Local phoneme synthesis never calls a network provider, including in local-only mode.
                import(/* webpackMode: "eager" */ '../../public/synthesize-ipa')
                    .then(({ pronounce }) => pronounce(ipa))
                    .then(dataUri => sendResponse({ dataUri }))
                    .catch(() => sendResponse({ code: 'PRONUNCIATION_FAILED' }));
                return true;
            }
            scOptions.get(['useDotCn','localTranslationOnly','localSpeechOnly'])
                .then(({ useDotCn, localTranslationOnly, localSpeechOnly }) => localTranslationOnly || localSpeechOnly ?
                    {code:getMessage('xbLocalOnly')} : (audio({ ...message.payload, com: !useDotCn })))
                .then(sendResponse).catch(()=>sendResponse({code:'AUDIO_FAILED'}));

            return true;
        }
        case types.SCTS_DETECT: {
            scOptions.get(['useDotCn','localTranslationOnly','localSpeechOnly'])
                .then(({ useDotCn, localTranslationOnly, localSpeechOnly }) => localTranslationOnly || localSpeechOnly ?
                    {code:getMessage('xbLocalOnly')} : (detect({ ...message.payload, com: !useDotCn })))
                .then(sendResponse).catch(()=>sendResponse({code:'DETECT_FAILED'}));

            return true;
        }
        case types.SCTS_SEND_TEXT_TO_SEPARATE_WINDOW: {
            const { text } = message.payload;

            text && createSeparateWindow(text, sender.tab?.incognito ? {denied:true} : message.payload.origin);

            return false;
        }
        case types.SCTS_SYNC_SETTINGS_TO_OTHER_BROWSERS: {
            syncSettingsToOtherBrowsers().then(() => sendResponse({saved:true})).catch(() => sendResponse({saved:false}));
            return true;
        }
        case types.SCTS_IS_COLLECTED: {
            let { text } = message.payload;

            text = text.trimStart().trimEnd();

            if (text) {
                Promise.all([
                    scIndexedDB.withTransaction([DB_STORE_COLLECTION], 'readonly', tx => findWord(tx.objectStore(DB_STORE_COLLECTION), text)),
                    sender.tab?.incognito ? Promise.resolve(undefined) : activityFor([text]),
                    lookupPronunciation(text,'en').catch(()=>undefined)
                ]).then(([value, counts, phonetic]) => sendResponse({ text: message.payload.text, isCollected: !!value, savedText: value?.text, activity: counts?.get(wordKey(text)), phonetic }))
                    .catch(() => sendResponse({ code: '' }));
            }
            else {
                sendResponse({ code: 'EMPTY_TEXT' });
            }

            return true;
        }
        case types.SCTS_ADD_TO_COLLECTION: {
            const { text, translations, origin } = message.payload;
            readPrivacy().then(policy => {
                const allow = origin && !sender.tab?.incognito && mayRecord(policy, origin.pageUrl) && origin.epoch === policy.lookupEpoch;
                return upsertCollectedText(text, translations, allow ? {
                    ...origin, pageUrl: cleanAddress(origin.pageUrl, policy.lookupShortUrl),
                    sentence: policy.lookupKeepSentence ? origin.sentence : undefined
                } : undefined);
            }).then(info => sendResponse({ saved: !!info, ...info }))
                .catch(() => sendResponse({ code: 'COLLECTION_WRITE_FAILED' }));
            return true;
        }
        case types.SCTS_TAG_WORD: {
            const { text, tag } = message.payload;
            if (!tag.trim() || tag.length > 40) { sendResponse({ saved: false }); return false; }
            patchWord(text, { tag: tag.trim() }).then(() => sendResponse({ saved: true }))
                .catch(() => sendResponse({ saved: false }));
            return true;
        }
        case types.SCTS_REMOVE_FROM_COLLECTION: {
            const {text,date} = message.payload;
            undoWord(text,date).then(saved=>sendResponse({saved})).catch(()=>sendResponse({saved:false}));
            return true;
        }
        case types.SCTS_GET_PAGE_TRANSLATION_CACHE: {
            const { keys, source, from, to } = message.payload;

            getCache(keys, source, from, to).then(data => sendResponse(data));

            return true;
        }
        case types.SCTS_SET_PAGE_TRANSLATION_CACHE: {
            const { cache, source, from, to } = message.payload;

            addCache(cache, source, from, to);
            
            return false;
        }
        case types.SCTS_GET_SPECIFY_SELECTORS: {
            const { hostAndPathname } = message.payload;

            getSpecifySelectors(hostAndPathname).then(data => sendResponse(data));

            return true;
        }
        case types.SCTS_GET_ALL_COLLECTED_TEXT: {
            scIndexedDB.getAllKeys('collection').then(data => sendResponse(data as string[]));

            return true;
        }
        case types.SCTS_GET_COLLECTED_BY_TEXT: {
            const { text } = message.payload;

            scIndexedDB.get('collection', text).then((data) => {
                if (data) {
                    sendResponse({ translations: data.translations });
                }
                else {
                    sendResponse({ code: 'NOT_COLLECTED' });
                }
            }).catch(() => sendResponse({ code: '' }));

            return true;
        }
        default: return;
    }
});
