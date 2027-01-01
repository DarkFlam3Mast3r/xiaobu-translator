import { wordTokens } from '../../public/english-voice';
import { lookupPronunciation } from '../../public/lookup-pronunciation';
import { splitPronunciations } from '../../public/pronunciations';

const page = 'voice/offscreen.html';
let starting: Promise<void> | undefined;

async function openVoice() {
    const contexts = await chrome.runtime.getContexts({contextTypes:[chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],documentUrls:[chrome.runtime.getURL(page)]});
    if (!contexts.length) {
        await chrome.offscreen.createDocument({
            url: page, reasons: [chrome.offscreen.Reason.WORKERS],
            justification: 'Run the bundled English pronunciation model in a dedicated local worker.'
        });
    }
}

export async function speakWord({text, ipa, voice, rate}: {
    text:string; ipa?:string; voice:'luna'|'jasper'; rate:number;
}) {
    if (typeof text!=='string' || !/^[a-z][a-z'’-]{0,63}$/i.test(text.trim()) ||
        (voice!=='luna' && voice!=='jasper')) { throw Error('Not an English word'); }
    // A speaker next to a particular IPA must never silently switch variants.
    const reading=ipa ?? splitPronunciations(await lookupPronunciation(text,'en'))[0];
    const ids=wordTokens(reading);
    if (!ids) { throw Error('No supported reading'); }
    const speed=Number.isFinite(rate) ? Math.max(0.7,Math.min(1.5,rate)) : 1;
    starting ??= openVoice().finally(()=>{ starting=undefined; });
    await starting;
    // Only numeric phonemes, speaker and tempo enter the audio worker.
    const result=await chrome.runtime.sendMessage({type:'XB_RENDER_WORD',ids,voice,speed});
    if (!result?.dataUri) { throw Error('Local voice unavailable'); }
    return {dataUri:result.dataUri as string,rate:speed};
}
