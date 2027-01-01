import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getMessage as t } from '../../public/i18n';
import { answered, fresh, grades, missed, restoreReview, schedule, type Grade, type ReviewState } from '../../public/study';
import { patchWord, wordKey, writeReview } from '../../public/vocabulary';
import { Context, dateText, dueText, Icon, interval, msg, Readings, translation, type Counts, type Word } from './StudyParts';
import { StudyPlan } from './StudyPlan';
import './study.css';

type Props = {
    words:Word[]; filtered:Word[]; counts:Counts; now:number; filterName:string;
    saveStamp:React.MutableRefObject<string>; updated:(word:Word)=>void; refresh:()=>void; close:()=>void;
};
type Answer = { original:Word; saved?:Word; hint:boolean };
type Round = { queue:Word[]; answers:Answer[] };
type Action = Grade|'undo'|'hint'|'reveal'|'skip';

export function Review({words,filtered,counts,now,filterName,saveStamp,updated,refresh,close}:Props) {
    const [scope,setScope]=useState(filterName?'filtered':'all');
    // Temporarily skip cards without a meaning so they cannot block the next round.
    const [skipped,setSkipped]=useState<Set<string>>(()=>new Set());
    const pool=useMemo(()=>{
        const list=scope==='filtered'?filtered:words;
        const candidates=skipped.size?list.filter(w=>!skipped.has(w.text)):list;
        if (scope==='all'||scope==='filtered') { return candidates; }
        if (scope==='repeat') { return candidates.filter(w=>(counts.get(wordKey(w.text))?.days??0)>=3); }
        return candidates.filter(w=>w.origin?.pageUrl===scope);
    },[words,filtered,counts,scope,skipped]);

    // Freeze the round, including order, until it ends. Writes check that the displayed version is current.
    const [round,setRound]=useState<Round>();
    const [plan,setPlan]=useState(true);
    const [hint,setHint]=useState(false);
    const [shown,setShown]=useState(false);
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const [undoable,setUndoable]=useState(false);
    const locked=useRef(false);
    const wrap=useRef<HTMLElement>(null);
    const index=round?.answers.length??0;
    const word=round?.queue[index];
    const def=word && translation(word);
    const meaning=def?.result.join(' ').trim() || word?.note?.trim();
    const hasSentence=!!word?.origin?.sentence?.trim();
    const stats=word && counts.get(wordKey(word.text));
    const last=word?.review;
    const conflict=error==='Conflict';

    useEffect(()=>{
        wrap.current?.focus({preventScroll:true});
        window.scrollTo(0,0);
    },[plan,index]);

    const toPlan=()=>{
        if (locked.current) { return; }
        if (!word && round && round.answers.some(a=>!a.saved)) {
            setSkipped(old=>new Set([...old,...round.answers.filter(a=>!a.saved).map(a=>a.original.text)]));
        }
        if (!word || conflict) { setRound(undefined);setShown(false);setHint(false);setUndoable(false); }
        if (conflict) { refresh(); }
        setError('');setPlan(true);
    };
    function start(queue:Word[]) {
        if (!word) { setRound({queue,answers:[]}); }
        setPlan(false);
    }

    async function commit(snapshot:Word,review:ReviewState) {
        const stamp=crypto.randomUUID();
        saveStamp.current=stamp;
        const saved=await writeReview(snapshot,review,stamp);
        updated(saved);
        return saved;
    }

    async function act(action:Action) {
        if (locked.current || !round || plan || conflict) { return; }
        if (action==='hint') { if (!shown && hasSentence) { setHint(true); } return; }
        if (action==='reveal') { setShown(true);return; }
        locked.current=true;setBusy(true);setError('');
        try {
            if (action==='undo') {
                const previous=round.answers.at(-1);
                if (!undoable || !previous) { return; }
                const {original,saved}=previous;
                const restored = saved?.review ? await commit(saved,restoreReview(original.review,saved.review,Date.now())) : original;
                const queue=[...round.queue];
                queue[index-1]=restored;
                setRound({queue,answers:round.answers.slice(0,-1)});
                setHint(previous.hint);setShown(true);setUndoable(false);
                return;
            }
            if (!word || !shown || (action==='good' && hint) || (action!=='skip' && !meaning)) { return; }
            const saved=action==='skip' ? undefined : await commit(word,schedule(word.review,action,Date.now(),hint));
            setRound({...round,answers:[...round.answers,{original:word,saved,hint}]});
            setShown(false);setHint(false);setUndoable(true);
        } catch (e) {
            setError(e instanceof Error && e.message==='CONFLICT'?'Conflict':'Failed');
        } finally { locked.current=false;setBusy(false); }
    }

    async function addNote() {
        if (!word || !round || locked.current) { return; }
        const note=window.prompt(msg('AddNote'))?.trim();
        if (!note) { return; }
        locked.current=true;setBusy(true);
        try {
            const patched=await patchWord(word.text,{note,previousNote:word.note});
            if (patched.review?.at!==word.review?.at) { setError('Conflict');return; }
            const queue=[...round.queue];
            queue[index]=patched;setRound({...round,queue});setError('');
        } catch { setError('Failed'); }
        finally { locked.current=false;setBusy(false); }
    }

    useEffect(()=>{
        if (plan || !word) { return; }
        function press(e:KeyboardEvent) {
            if (e.repeat || e.isComposing || e.ctrlKey || e.altKey || e.metaKey ||
                (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable=true]'))) {return;}
            let action:Action|undefined;
            if (e.code==='Space' && !shown && !(e.target instanceof Element && e.target.closest('.back,.undo,.hint'))) {
                action='reveal';
            }
            else if (e.key.toLowerCase()==='h' && !shown) { action='hint'; }
            else if (shown && /^[123]$/.test(e.key)) { action=grades[Number(e.key)-1]; }
            if (action) { e.preventDefault();void act(action); }
        }
        document.addEventListener('keydown',press);
        return ()=>document.removeEventListener('keydown',press);
    });

    return <main className="xb-study" ref={wrap} tabIndex={-1}>
        {plan || !round ? <StudyPlan words={words} pool={pool} counts={counts} now={now} scope={scope}
            filterName={filterName} setScope={setScope} start={start} close={close}
            remaining={word?round?.queue.slice(index):undefined}/> :
        <div className="study">
            <div className="crumb">
                <button className="subbtn back" disabled={busy} onClick={toPlan}><Icon name="back" size={17}/>{msg('Back')}</button>
                <div className="pos" aria-live="polite">{word && (index+1)+' / '+round.queue.length}</div>
                {undoable && <button className="subbtn undo" disabled={busy||conflict} onClick={()=>void act('undo')}>
                    <Icon name="undo" size={17}/>{msg('Undo')}</button>}
            </div>
            {error && <p role="alert">{msg(error)}</p>}
            {word ? <>
                <progress value={index} max={round.queue.length} aria-label={t('xbReview')}/>
                <div className="steps" aria-hidden="true">{round.queue.map((w,i)=>
                    <i key={w.text} className={i<index?'done':i===index?'now':''}/>)}</div>
                <section className="sheet flash">
                    <div className="bookmark"><Icon name="paw" size={22}/></div>
                    <div className="info"><Icon name="clock" size={16}/>
                        {!last || fresh(last)?msg('First'):missed(last)?msg('Retry'):msg('Last')+' · '+dateText(answered(last))}
                        {!!stats?.recent && <><i/>{msg('Thirty')} · {msg('Freq',stats.days,stats.recent)}</>}
                    </div>
                    <h1 dir="auto" lang={def?.from && def.from!=='auto'?def.from:undefined} aria-live="polite">{word.text}</h1>
                    <Readings key={word.text} word={word}/>
                    {shown && <h2 className="meaning" dir="auto">{meaning||msg('NoMeaning')}</h2>}
                    {(hint||shown) && <Context word={word}/>}
                    {shown && def && word.note && <p className="note" dir="auto">{word.note}</p>}
                    {!shown ? <>
                        <div className="recall">{msg(hint?'WithHint':hasSentence?'Recall':'NoHint')}</div>
                        <div className="actions">
                            {hasSentence && !hint && <button className="hintbtn hint" onClick={()=>void act('hint')}>
                                <Icon name="bulb" size={17}/>{msg('Hint')} <kbd>H</kbd></button>}
                            <button className="mainbtn reveal" onClick={()=>void act('reveal')}>{t('xbReveal')} <kbd>{msg('Space')}</kbd></button>
                        </div>
                    </> : <div className="gradebox">
                        {meaning ? <>
                            <div className="ask">{msg(hint?'PromptHint':'Prompt')}</div>
                            <div className="grades">{grades.map((g,i)=>{
                                if (g==='good' && hint) { return null; }
                                const {due}=schedule(last,g,now,hint);
                                return <button key={g} data-grade={g} className={'rate r'+i} disabled={busy||conflict}
                                    onClick={()=>void act(g)} title={dateText(due)}>
                                    <kbd>{i+1}</kbd><span>{msg(g)}</span><small>{interval(due,now)}</small>
                                </button>;
                            })}</div>
                        </> : <div className="actions">
                            <button className="hintbtn" disabled={busy} onClick={()=>void act('skip')}>{msg('Skip')}</button>
                            <button className="mainbtn" disabled={busy} onClick={()=>void addNote()}>{msg('AddNote')}</button>
                        </div>}
                    </div>}
                </section>
            </> : <section className="sheet summary">
                <div className="flag"><Icon name="check" size={24}/></div>
                <h1>{msg('Done',round.answers.filter(a=>a.saved).length)}</h1>
                <div className="results">{round.answers.map(({saved,original,hint})=>{
                    const r=saved?.review;
                    const g=r?.grade;
                    return <div key={original.text} className="result"><span className="name" dir="auto">{original.text}</span>
                        {r && g && g!=='new'?<>
                            <span className={'reply r'+grades.indexOf(g)}>{msg(hint&&g==='hard'?'Helped':g)}</span>
                            <span>{dueText(r.due,now)}</span></>:<span>{msg('Skipped')}</span>}
                    </div>;
                })}</div>
                <button className="mainbtn" onClick={toPlan}>{msg('Back')}<Icon name="arrow"/></button>
            </section>}
        </div>}
    </main>;
}
