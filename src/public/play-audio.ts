import { GOOGLE_COM, BING_COM, BAIDU_COM } from '../constants/translateSource';
import scOptions from './sc-options';
import { sendDetect, sendAudio } from './send';

type Playback = {
    onPause?: () => void;
    onError?: () => void;
    audio?: HTMLAudioElement;
    utterance?: SpeechSynthesisUtterance;
};
type AudioRequest = { text: string; source?: string; from?: string; auto?: boolean };
let active: Playback | undefined;
// Reuse the most recent online recording. Keep network requests and playback scoped to the active click.
let recording: { source: string; text: string; from: string; parts: string[] } | undefined;

const finish = (task: Playback, error = false) => {
    if (active !== task) { return; }
    active = undefined;
    task.onPause?.();
    if (error) { task.onError?.(); }
};

export const pauseAudio = () => {
    const task = active;
    if (!task) { return; }
    finish(task);
    if (task.utterance) { window.speechSynthesis?.cancel(); }
    task.audio?.pause();
};

const localVoice = (task: Playback, text: string, from: string) => {
    const lang = (from && !['auto','und'].includes(from) ? from :
        (/^[a-z' -]+$/i.test(text) ? 'en-US' : navigator.language)).toLowerCase().replaceAll('_','-');
    const voices = window.speechSynthesis?.getVoices().filter(v => v.localService) ?? [];
    const match = voices.find(v => v.lang.toLowerCase() === lang) ??
        voices.find(v => v.lang.toLowerCase().split('-')[0] === lang.split('-')[0]);
    if (!match) { finish(task, true); return; }
    const utter = new SpeechSynthesisUtterance(text);
    task.utterance = utter;
    utter.voice = match;
    utter.lang = match.lang;
    utter.volume = scOptions.getInit().audioVolume / 100;
    utter.rate = scOptions.getInit().audioPlaybackRate;
    utter.onend = () => finish(task);
    utter.onerror = e => finish(task, e.error !== 'canceled' && e.error !== 'interrupted');
    window.speechSynthesis.speak(utter);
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

const start = async (task: Playback, text: string, source: string, from: string) => {
    const settings = scOptions.getInit();
    if (settings.localSpeechOnly || settings.localTranslationOnly || ![GOOGLE_COM, BING_COM, BAIDU_COM].includes(source)) {
        localVoice(task, text, from);
        return;
    }
    const pieces = source === GOOGLE_COM ? chunks(text) : [text];
    if (!from || from === 'auto' || from === 'und') {
        const result = await sendDetect(pieces[0], source);
        if (task !== active) { return; }
        if ('code' in result || !result.langCode) { finish(task, true); return; }
        from = result.langCode;
    }
    if (!recording || recording.source !== source || recording.text !== text || recording.from !== from) {
        recording = { source, text, from, parts: [] };
    }
    const { parts } = recording;
    const audio = new Audio();
    task.audio = audio;
    let index = 0;
    const next = async () => {
        if (active !== task) { return; }
        if (index >= pieces.length) { finish(task); return; }
        if (!parts[index]) {
            const response = await sendAudio(pieces[index], source, from);
            if (active !== task) { return; }
            if ('code' in response || !response.dataUri) { finish(task,true); return; }
            parts[index] = response.dataUri;
        }
        audio.volume = scOptions.getInit().audioVolume / 100;
        audio.src = parts[index++];
        audio.playbackRate = scOptions.getInit().audioPlaybackRate;
        await audio.play();
    };
    audio.onended = () => void next().catch(() => finish(task,true));
    audio.onerror = () => finish(task,true);
    await next();
};

export const playAudio = ({ text, source, from = '', auto }: AudioRequest, onPause?: () => void, onError?: () => void) => {
    const settings = scOptions.getInit();
    if (auto && (!settings.autoPlayAudio || (settings.autoPlayAudioLangs.length && !settings.autoPlayAudioLangs.includes(from)))) { return; }
    pauseAudio();
    const task: Playback = { onPause, onError };
    active = task;
    if (!text.trim()) { finish(task, true); return; }
    const selected = (!source || settings.keepUsingDefaultAudioSource) ? settings.defaultAudioSource : source;
    void start(task, text, selected, from).catch(() => finish(task,true));
};

scOptions.listen(['audioVolume','audioPlaybackRate','defaultAudioSource','keepUsingDefaultAudioSource',
    'autoPlayAudio','autoPlayAudioLangs','localSpeechOnly','localTranslationOnly'], changes => {
    scOptions.setInit(changes);
    if (changes.localSpeechOnly || changes.localTranslationOnly) {
        pauseAudio();
        recording = undefined;
    }
    if (active?.audio && changes.audioVolume !== undefined) { active.audio.volume = changes.audioVolume / 100; }
    if (active?.audio && changes.audioPlaybackRate !== undefined) { active.audio.playbackRate = changes.audioPlaybackRate; }
});
