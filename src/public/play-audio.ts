import { GOOGLE_COM, BING_COM, BAIDU_COM } from '../constants/translateSource';
import scOptions from './sc-options';
import { sendDetect, sendAudio } from './send';

type Playback = {
    onPause?: () => void;
    onError?: () => void;
    context?: AudioContext;
    gain?: GainNode;
    node?: AudioBufferSourceNode;
    utterance?: SpeechSynthesisUtterance;
    cancelWait?: () => void;
};
type AudioRequest = { text: string; source?: string; from?: string; auto?: boolean; ipa?: string; local?: boolean };
let active: Playback | undefined;
let recording: { source: string; text: string; from: string; parts: string[] } | undefined;

const finish = (task: Playback, error = false) => {
    if (active !== task) { return; }
    active = undefined;
    task.cancelWait?.();
    if (task.node) {
        task.node.stop();
    }
    if (task.context) { void task.context.close().catch(() => undefined); }
    task.onPause?.();
    if (error) { task.onError?.(); }
};

export const pauseAudio = () => {
    const task = active;
    if (!task) { return; }
    finish(task);
    if (task.utterance) { window.speechSynthesis?.cancel(); }
};

const localVoice = (task: Playback, text: string, from: string) => {
    const synthesis = window.speechSynthesis;
    if (!synthesis || typeof SpeechSynthesisUtterance === 'undefined') { finish(task, true); return; }
    const lang = (from && !['auto','und'].includes(from) ? from :
        (/^[a-z' -]+$/i.test(text) ? 'en-US' : /[\u3400-\u9fff]/.test(text) ? 'zh-CN' : navigator.language)).toLowerCase().replaceAll('_','-');
    const speak = () => {
        if (active !== task) { return; }
        const voices = synthesis.getVoices().filter(v => v.localService);
        const match = voices.find(v => v.lang.toLowerCase() === lang) ??
            voices.find(v => v.lang.toLowerCase().split('-')[0] === lang.split('-')[0]);
        if (!match) { return; }
        task.cancelWait?.();
        const utter = new SpeechSynthesisUtterance(text);
        task.utterance = utter;
        utter.voice = match;
        utter.lang = match.lang;
        utter.volume = scOptions.getInit().audioVolume / 100;
        utter.rate = scOptions.getInit().audioPlaybackRate;
        utter.onend = () => finish(task);
        utter.onerror = e => finish(task, e.error !== 'canceled' && e.error !== 'interrupted');
        try { synthesis.speak(utter); } catch { finish(task, true); }
    };
    // Chrome can initially return [] while it enumerates installed voices.
    const timer = window.setTimeout(() => finish(task, true), 950);
    task.cancelWait = () => {
        clearTimeout(timer);
        synthesis.removeEventListener('voiceschanged', speak);
        task.cancelWait = undefined;
    };
    synthesis.addEventListener('voiceschanged', speak);
    speak();
};

const chunks = (text: string) => {
    const parts: string[] = [];
    for (const token of text.split(/(?<=[.。?？,，:：;；\s])/)) {
        if (!token) { continue; }
        if (parts.length && parts[parts.length-1].length + token.length <= 200) {
            parts[parts.length-1] += token;
        } else {
            for (let i=0; i<token.length; i+=200) { parts.push(token.slice(i,i+200)); }
        }
    }
    return parts;
};

// Decode the extension's bytes directly. An HTML audio element with a data URL can be
// rejected by the host page's media-src policy even after a successful provider request.
const start = async (task: Playback, text: string, source: string, from: string, ipa?: string) => {
    const context = task.context = new AudioContext();
    const gain = task.gain = context.createGain();
    gain.connect(context.destination);
    if (context.state !== 'running') {
        try {
            await Promise.race([context.resume(), new Promise<void>((_, reject) => {
                const timer = window.setTimeout(() => reject(new Error('Audio context suspended')), 1800);
                task.cancelWait = () => clearTimeout(timer);
            })]);
        } finally {
            task.cancelWait?.();
            task.cancelWait = undefined;
        }
        if (active !== task) { return; }
    }
    const pieces = !ipa && source === GOOGLE_COM ? chunks(text) : [text];
    if (!ipa && (!from || from === 'auto' || from === 'und')) {
        const result = await sendDetect(pieces[0], source);
        if (task !== active) { return; }
        if ('code' in result || !result.langCode) { throw new Error('Unknown language'); }
        from = result.langCode;
    }
    // A specific reading must never use the cached default pronunciation of the spelling.
    if (!ipa && (!recording || recording.source !== source || recording.text !== text || recording.from !== from)) {
        recording = { source, text, from, parts: [] };
    }
    const parts = ipa ? [] : recording!.parts;
    for (let index = 0; index < pieces.length; index++) {
        if (active !== task) { return; }
        try {
            let uri = parts[index];
            if (!uri) {
                const response = await sendAudio(pieces[index], source, from, ipa);
                if (active !== task) { return; }
                if ('code' in response || !response.dataUri) { throw new Error('Audio unavailable'); }
                uri = response.dataUri;
            }
            const bytes = Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), ch => ch.charCodeAt(0));
            const buffer = await context.decodeAudioData(bytes.buffer);
            if (active !== task) { return; }
            parts[index] = uri;
            gain.gain.value = scOptions.getInit().audioVolume / 100;
            const node = task.node = context.createBufferSource();
            node.buffer = buffer;
            node.playbackRate.value = scOptions.getInit().audioPlaybackRate;
            node.connect(gain);
            await new Promise<void>(resolve => {
                node.onended = () => resolve();
                node.start();
            });
            task.node = undefined;
        } catch {
            if (active !== task) { return; }
            if (ipa) { finish(task, true); }
            else { localVoice(task, pieces.slice(index).join(''), from); }
            return;
        }
    }
    finish(task);
};

export const playAudio = ({ text, source, from = '', auto, ipa, local }: AudioRequest, onPause?: () => void, onError?: () => void) => {
    const settings = scOptions.getInit();
    if (auto && (!settings.autoPlayAudio || (settings.autoPlayAudioLangs.length && !settings.autoPlayAudioLangs.includes(from)))) { return; }
    pauseAudio();
    const task: Playback = { onPause, onError };
    active = task;
    if (!text.trim()) { finish(task, true); return; }
    const selected = (!source || settings.keepUsingDefaultAudioSource) ? settings.defaultAudioSource : source;
    if (!ipa && (local || settings.localSpeechOnly || settings.localTranslationOnly || ![GOOGLE_COM, BING_COM, BAIDU_COM].includes(selected))) {
        localVoice(task, text, from);
    } else {
        void start(task, text, selected, from, ipa).catch(() => {
            if (active !== task) { return; }
            if (ipa) { finish(task, true); }
            else { localVoice(task, text, from); }
        });
    }
    if (active === task) { return () => { if (active === task) { pauseAudio(); } }; }
};

scOptions.listen(['audioVolume','audioPlaybackRate','defaultAudioSource','keepUsingDefaultAudioSource',
    'autoPlayAudio','autoPlayAudioLangs','localSpeechOnly','localTranslationOnly'], changes => {
    scOptions.setInit(changes);
    if (changes.localSpeechOnly || changes.localTranslationOnly) {
        pauseAudio();
        recording = undefined;
    }
    if (active?.gain && changes.audioVolume !== undefined) { active.gain.gain.value = changes.audioVolume / 100; }
    if (active?.node && changes.audioPlaybackRate !== undefined) { active.node.playbackRate.value = changes.audioPlaybackRate; }
});
