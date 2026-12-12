import { useEffect, useRef, useState } from 'react';
import type { LookupEntry } from '../../public/lookup-history';

const speechLanguage = (from: string) => {
    const code = from.trim().toLowerCase().replaceAll('_', '-');
    if (code === 'en') { return 'en-US'; }
    if (code === 'zh' || code === 'zh-hans') { return 'zh-CN'; }
    if (code === 'zh-hant') { return 'zh-TW'; }
    if (!code || code === 'auto' || code === 'und') { return document.documentElement.lang || navigator.language; }
    return code;
};

const startingAudioSettings = { audioVolume: 100, audioPlaybackRate: 1, localSpeechOnly: false, localTranslationOnly: false };

export const useLookupSpeech = () => {
    const active = useRef<{ id: string; utterance: SpeechSynthesisUtterance } | undefined>(undefined);
    const audioSettings = useRef({ ...startingAudioSettings, localSpeechOnly: true });
    const [playing, setPlaying] = useState<string>();
    const [speechError, setSpeechError] = useState(false);

    useEffect(() => {
        let mounted = true;
        const readSettings = () => {
            void chrome.storage.local.get(startingAudioSettings).then(value => {
                if (mounted) {
                    audioSettings.current = {
                        localSpeechOnly: !!value.localSpeechOnly, localTranslationOnly: !!value.localTranslationOnly,
                        audioVolume: typeof value.audioVolume === 'number' && Number.isFinite(value.audioVolume)
                            ? value.audioVolume : startingAudioSettings.audioVolume,
                        audioPlaybackRate: typeof value.audioPlaybackRate === 'number' && Number.isFinite(value.audioPlaybackRate)
                            ? value.audioPlaybackRate : startingAudioSettings.audioPlaybackRate
                    };
                }
            }).catch(() => undefined);
        };
        const onSettingsChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
            if (area === 'local' && (changes.audioVolume || changes.audioPlaybackRate || changes.localSpeechOnly || changes.localTranslationOnly)) { readSettings(); }
        };
        readSettings();
        chrome.storage.onChanged.addListener(onSettingsChanged);
        return () => {
            mounted = false;
            chrome.storage.onChanged.removeListener(onSettingsChanged);
            if (active.current) {
                active.current = undefined;
                window.speechSynthesis?.cancel();
            }
        };
    }, []);

    const speak = (entry: Pick<LookupEntry,'id'|'text'|'result'>) => {
        const synthesis = window.speechSynthesis;
        if (!synthesis || typeof SpeechSynthesisUtterance === 'undefined') { setSpeechError(true); return; }

        const wasPlaying = active.current?.id === entry.id;
        active.current = undefined;
        synthesis.cancel();
        setPlaying(undefined);
        setSpeechError(false);
        if (wasPlaying) { return; }

        const utterance = new SpeechSynthesisUtterance(entry.text);
        utterance.lang = speechLanguage(entry.result.from || '');
        const locale = utterance.lang.toLowerCase();
        const primary = locale.split('-')[0];
        const voices = synthesis.getVoices().filter(voice => voice.localService);
        const voice = voices.find(item => item.lang.toLowerCase() === locale)
            ?? voices.find(item => item.lang.toLowerCase().split('-')[0] === primary);
        if (voice) { utterance.voice = voice; }
        else if (audioSettings.current.localSpeechOnly || audioSettings.current.localTranslationOnly) { setSpeechError(true); return; }

        const { audioVolume, audioPlaybackRate } = audioSettings.current;
        utterance.volume = Math.min(1, Math.max(0, audioVolume / 100));
        utterance.rate = Math.min(10, Math.max(0.1, audioPlaybackRate));

        const finish = (failed: boolean) => {
            if (active.current?.utterance !== utterance) { return; }
            active.current = undefined;
            setPlaying(undefined);
            setSpeechError(failed);
        };
        utterance.onend = () => finish(false);
        utterance.onerror = event => finish(event.error !== 'canceled' && event.error !== 'interrupted');
        active.current = { id: entry.id, utterance };
        setPlaying(entry.id);
        try { synthesis.speak(utterance); } catch { finish(true); }
    };

    return { speak, playing, speechError };
};
