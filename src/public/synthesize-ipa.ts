import meSpeak from 'mespeak';
import config from 'mespeak/src/mespeak_config.json';
import voice from 'mespeak/voices/en/en-us.json';
import { toPhonemes } from './pronunciations';

// Only the extension worker loads the engine, on the first request for a specific reading.
meSpeak.loadConfig(config);
meSpeak.loadVoice(voice);

export const pronounce = async (ipa: string): Promise<string> => {
    const phonemes = toPhonemes(ipa);
    if (!phonemes) { throw new Error('Unsupported pronunciation'); }
    const audio = meSpeak.speak('[[' + phonemes + ']]', { rawdata: 'data-url', speed: 145 });
    if (!audio || audio.length < 128) { throw new Error('No recording'); }
    return audio;
};
