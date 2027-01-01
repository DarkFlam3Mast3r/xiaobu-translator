import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getMessage } from '../../public/i18n';
import { localDay } from '../../public/study';
import { returnLink } from '../../public/lookup-policy';
import { Phonetic } from '../../components/Phonetic';
import type { StoreCollectionValue } from '../../public/sc-indexed-db';
import type { Activity } from '../../public/vocabulary';

export type Word = StoreCollectionValue;
export type Counts = Map<string, Activity>;
export const msg = (key: string, ...values:(number|string)[]) =>
    getMessage('xbStudy'+key).replace(/\{(\d+)\}/g, (_,i) => String(values[i]));

const paths = {
    help: <><circle cx="12" cy="12" r="9.25"/><path d="M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5.9-1.5 2.3m0 3h.01"/></>,
    date: <><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2"/></>,
    arrow: <><path d="M4 12h16m-7-7 7 7-7 7"/></>,
    back: <><path d="M20 12H4m7-7-7 7 7 7"/></>,
    next: <><path d="m9 5 7 7-7 7"/></>,
    down: <><path d="m6 9 6 6 6-6"/></>,
    check: <><path d="m4 13 5 5L20 6"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>,
    bulb: <><path d="M9 18h6m-5 3h4M9 15c0-2-4-3-4-7a7 7 0 0 1 14 0c0 4-4 5-4 7Z"/></>,
    undo: <><path d="M9 5 3 11l6 6M3 11h10q8 0 8 8"/></>,
    x: <><path d="M5 5l14 14M19 5 5 19"/></>,
    layers: <><path d="m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5"/></>,
    chart: <><path d="M4 20v-6m5 6V8m6 12V4m5 16V11" strokeWidth="2.6"/></>,
    repeat: <><path d="M3 11V9q0-3 3-3h14m-3-3 3 3-3 3m4 4v2q0 3-3 3H4m3 3-3-3 3-3"/></>,
    paw: <><g fill="currentColor" stroke="none"><ellipse cx="4" cy="10" rx="2.4" ry="3.3" transform="rotate(-22 4 10)"/><ellipse cx="9" cy="6" rx="2.4" ry="3.4"/><ellipse cx="15.5" cy="6" rx="2.4" ry="3.4"/><ellipse cx="20" cy="10" rx="2.3" ry="3.3" transform="rotate(22 20 10)"/><path d="M12 11c-5 0-10 10-4 10 3 0 3-1 4-1s3 1 5 1c6 0 1-10-5-10"/></g></>,
};
export function Icon({name,size=18}:{name:keyof typeof paths;size?:number}) {
    return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

const language = chrome.i18n.getUILanguage();
const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language, options).format;
export const dateText = format({month:'short',day:'numeric'});
export const clockText = format({hour:'2-digit',minute:'2-digit'});
export const weekday = format({weekday:'short'});
export const fullDate = format({year:'numeric',month:'short',day:'numeric'});
const ordinal = (at:number) => {
    const d = new Date(at);
    return Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()) / 86400000;
};
export function dueText(due:number, now:number) {
    const diff = ordinal(due) - ordinal(now);
    if (diff < 0) { return msg('Late',-diff); }
    if (!diff) { return due<=now ? msg('Due') : msg('Later',clockText(due)); }
    return diff===1 ? msg('Tomorrow') : dateText(due);
}
export function interval(due:number, now:number) {
    if (due-now === 600000) { return msg('Minutes'); }
    const diff = ordinal(due)-ordinal(now);
    return diff===1 ? msg('Tomorrow') : msg('Days',diff);
}

// Wake for the next due time, at midnight, or after returning to a suspended page.
export function useReviewTime(words:Word[]) {
    const [now,setNow] = useState(Date.now);
    const next = useMemo(()=>words.reduce((time,w)=>{
        const due=w.review?.due;
        return due && due>now ? Math.min(due,time) : time;
    },localDay(now,1)),[words,now]);
    useEffect(()=>{
        const tick=()=>setNow(Date.now());
        const timer=window.setTimeout(tick,Math.max(30,next-Date.now()+20));
        window.addEventListener('focus',tick);
        document.addEventListener('visibilitychange',tick);
        return ()=>{
            window.clearTimeout(timer);
            window.removeEventListener('focus',tick);
            document.removeEventListener('visibilitychange',tick);
        };
    },[next,now]);
    return now;
}

export function translation(w: Word) {
    for (const {translateRequest:req} of w.translations) {
        if (req.status==='finished' && req.result.result.join(' ').trim()) { return req.result; }
    }
}
export function Readings({word}:{word:Word}) {
    const result=translation(word);
    return <div className="voices">
        <Phonetic key={word.text} text={word.text} from={result?.from} provided={result?.phonetic} local/>
    </div>;
}
export const Context = ({word}:{word:Word}) => {
    const info = word.origin;
    if (!info?.pageUrl && !info?.sentence) { return null; }
    const sentence = info.sentence;
    const at = sentence?.toLowerCase().indexOf(word.text.toLowerCase()) ?? -1;
    return <aside className="xb-context">
        {sentence && <blockquote dir="auto">{at < 0 ? sentence : <>{sentence.slice(0,at)}<mark>{sentence.slice(at,at+word.text.length)}</mark>{sentence.slice(at+word.text.length)}</>}</blockquote>}
        {info.pageUrl && <><a href={returnLink(info.pageUrl, sentence || word.text)} target="_blank" rel="noopener noreferrer">
            {info.pageTitle || info.pageUrl} ↗</a> · {new Date(info.createdAt).toLocaleDateString()}</>}
    </aside>;
};

export function Modal({title,close,children}:{title:string;close:()=>void;children:React.ReactNode}) {
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(()=>{
        const node = ref.current!;
        node.showModal();
        return ()=>node.close();
    },[]);
    return <dialog ref={ref} aria-labelledby="xb-study-title" onCancel={close} onClick={e=>{
        if (e.target !== e.currentTarget) { return; }
        const r=e.currentTarget.getBoundingClientRect();
        if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) { close(); }
    }}>
        <div className="mhead"><h2 id="xb-study-title" dir="auto">{title}</h2>
            <button type="button" className="subbtn" onClick={close} aria-label={msg('Close')}><Icon name="x"/></button></div>
        {children}
    </dialog>;
}
