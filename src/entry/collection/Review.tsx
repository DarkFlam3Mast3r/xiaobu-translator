import React, { useState } from 'react';
import type { StoreCollectionValue as Word } from '../../public/sc-indexed-db';
import { patchWord, reviewResult } from '../../public/vocabulary';
import { returnLink } from '../../public/lookup-policy';
import { getMessage as t } from '../../public/i18n';
import { useLookupSpeech } from '../history/useLookupSpeech';
import { Phonetic } from '../../components/Phonetic';

export const Context = ({word}:{word:Word}) => {
    const info = word.origin;
    if (!info?.pageUrl) { return null; }
    const sentence = info.sentence;
    const at = sentence?.toLowerCase().indexOf(word.text.toLowerCase()) ?? -1;
    return <aside className="xb-context">
        {sentence && <blockquote dir="auto">{at < 0 ? sentence : <>{sentence.slice(0,at)}<mark>{sentence.slice(at,at+word.text.length)}</mark>{sentence.slice(at+word.text.length)}</>}</blockquote>}
        <a href={returnLink(info.pageUrl, sentence || word.text)} target="_blank" rel="noopener noreferrer">
            {info.pageTitle || info.pageUrl} ↗</a> · {new Date(info.createdAt).toLocaleDateString()}
    </aside>;
};
export function Review({queue,close,refresh}:{queue: Word[];close:()=>void;refresh:()=>void}) {
    const [index, setIndex] = useState(0);
    const [reveal,setReveal] = useState(false);
    const [busy,setBusy] = useState(false);
    const [error,setError] = useState(false);
    const {speak,playing,speechError}=useLookupSpeech();
    const word = queue[index];
    const first = word?.translations.find(item=>item.translateRequest.status==='finished')?.translateRequest;
    const result = first?.status==='finished' ? first.result : undefined;
    const grade = async (known:boolean) => {
        setBusy(true);
        try {
            await patchWord(word.text,{review:reviewResult(word,known)});
            setIndex(i=>i+1);setReveal(false);setError(false);
        } catch { setError(true); }
        finally { setBusy(false); }
    };
    return <div className="xb-study">
        <button type="button" className="xb-back" onClick={()=>{refresh();close();}}>← {t('collectionTitle')}</button>
        <section><img src="/image/icon-128.png" alt="" width="68" height="68"/>
            <p>{t('xbReview')} · {index} / {queue.length}</p>
            <progress value={index} max={queue.length || 1} />
            {word ? <>
                <h1 dir="auto">{word.text}</h1>
                <Phonetic text={word.text} from={result?.from} provided={result?.phonetic} />
                {result && <button type="button" onClick={()=>speak({id:word.text,text:word.text,result})}>{t(playing===word.text?'lookupStopSpeech':'lookupSpeak')}</button>}
                {speechError && <p role="alert">{t('lookupSpeechError')}</p>}
                <Context word={word}/>
                {reveal ? <>
                    <h2 dir="auto">{result?.result.join(' ') ?? '—'}</h2><p>{word.note}</p>
                    <button type="button" disabled={busy} onClick={()=>void grade(false)}>{t('xbAgain')}</button>
                    <button type="button" disabled={busy} className="primary" onClick={()=>void grade(true)}>{t('xbKnown')}</button>
                </> : <button className="primary reveal" type="button" onClick={()=>setReveal(true)}>{t('xbReveal')}</button>}
                {error && <p role="alert">{t('lookupFailure')}</p>}
            </> : <><h2>{t(queue.length?'xbComplete':'xbNothing')}</h2>
                <button type="button" onClick={close}>{t('collectionTitle')}</button></>}
        </section>
    </div>;
}
