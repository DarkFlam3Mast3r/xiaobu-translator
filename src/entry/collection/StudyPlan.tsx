import React, { useMemo, useState } from 'react';
import { getMessage as t } from '../../public/i18n';
import { answered, fresh, grades, localDay, missed, preview, type Grade } from '../../public/study';
import { queryLookups, saveLookupToCollection } from '../../public/lookup-history';
import { repeatedCandidates, studyPlan, wordKey, type Activity } from '../../public/vocabulary';
import { clockText, Context, dateText, dueText, fullDate, Icon, interval, Modal, msg, Readings, translation,
    weekday, type Counts, type Word } from './StudyParts';

function Forecast({word,now}:{word:Word;now:number}) {
    const [grade,setGrade]=useState<Grade>('good');
    const anchor = Math.max(now,word.review?.due??0);
    const path = preview(word.review,grade,now);
    return <div className="simulation">
        <div className="sim-head"><b>{msg('Try')}</b><small>{msg('NoChange')}</small></div>
        <div className="sim-opts">{grades.map(g=>
            <button key={g} aria-pressed={grade===g} onClick={()=>setGrade(g)}>{msg(g)}</button>)}</div>
        <div className="assumption">{msg('Assume',anchor===now?msg('Now'):dueText(anchor,now),msg(grade))}</div>
        <div className="path" aria-live="polite">
            {path.map(({due},i)=><React.Fragment key={i}>
                {i>0 && <Icon name="next" size={16}/>}
                <div title={fullDate(due)}><b>{localDay(due)===localDay(anchor) && anchor===now?clockText(due):dateText(due)}</b>
                    <small>{interval(due,i?path[i-1].due:anchor)}</small></div>
            </React.Fragment>)}
        </div>
    </div>;
}

const frequency = (stats?:Activity) => stats?.recent ? msg('Freq', stats.days, stats.recent) : '—';
function Details({word,counts,now}:{word:Word;counts:Counts;now:number}) {
    const r=word.review;
    return <div className="dcard">
        <Readings word={word}/>
        <div className="meaning" dir="auto">{translation(word)?.result.join(' ')}</div>
        <Context word={word}/>
        {word.note && <p className="note" dir="auto">{word.note}</p>}
        <div className="dl"><span>{msg('Thirty')}</span><b>{frequency(counts.get(wordKey(word.text)))}</b></div>
        <div className="dl"><span>{msg('NextTime')}</span><b>{r && !fresh(r)?dueText(r.due,now):msg('First')}</b></div>
        {r && !fresh(r) && <div className="dl"><span>{msg('Last')}</span><b>
            {fullDate(answered(r))} · {r.grade?msg(r.grade):msg(r.known?'good':'again')}{r.hinted?' · '+msg('Hint'):''}
        </b></div>}
        <Forecast word={word} now={now}/>
    </div>;
}

function Suggestions({words,counts}:{words:Word[];counts:Counts}) {
    const suggestions = useMemo(()=>repeatedCandidates(words,counts),[words,counts]);
    const [adding,setAdding]=useState('');
    const [status,setStatus]=useState('');
    async function save(text:string) {
        setAdding(text);setStatus('');
        try {
            const {entries}=await queryLookups({text,limit:1});
            if (!entries.length || !await saveLookupToCollection(entries[0].id)) { throw Error('MISSING'); }
            setStatus(text+' · '+t('lookupSaved'));
        } catch { setStatus(msg('Failed')); }
        finally { setAdding(''); }
    }
    return <section className="sheet side">
        <div className="section-head"><h2><Icon name="repeat" size={20}/>{msg('Frequent')}</h2><small>{msg('Unsaved')}</small></div>
        {suggestions.map(({text,stats})=><div className="sug" key={text}>
            <div className="sugname"><span className="name" dir="auto">{text}</span><small>{frequency(stats)}</small></div>
            <button disabled={!!adding} className="mini" aria-label={t('lookupSaveWord')+' '+text}
                title={t('lookupSaveWord')} onClick={()=>void save(text)}><Icon name="plus" size={17}/></button>
        </div>)}
        {!suggestions.length && <p className="quiet">{msg('EmptySuggest')}</p>}
        {status && <p role="status">{status}</p>}
    </section>;
}

type PlanProps = {
    words:Word[]; pool:Word[]; counts:Counts; now:number;
    scope:string; setScope:(value:string)=>void; filterName:string;
    start:(queue:Word[])=>void; remaining?:Word[]; close:()=>void;
};
const suggestKey='xb:study-suggestions';

export function StudyPlan({words,pool,counts,now,scope,setScope,filterName,start,remaining,close}:PlanProps) {
    const [showSuggestions,setShowSuggestions]=useState(()=>localStorage.getItem(suggestKey)!=='off');
    const [rules,setRules]=useState(false);
    const [day,setDay]=useState<number>();
    const [detail,setDetail]=useState<string>();
    const articleNames=useMemo(()=>{
        const names=new Map<string,string>();
        for (const {origin} of words) {
            if (origin?.pageUrl) { names.set(origin.pageUrl,origin.pageTitle||origin.pageUrl); }
        }
        return names;
    },[words]);
    const {queue,total,days,earliest}=useMemo(()=>studyPlan(pool,counts,now),[pool,counts,now]);
    const list=remaining??queue;
    const count=list.length;
    const newCount=list.filter(w=>fresh(w.review)).length;
    const stats=[count>newCount && msg('DueCount',count-newCount),newCount>0 && msg('FreshCount',newCount),
        msg('Estimate',Math.ceil(count/3))].filter(Boolean).join('　·　');
    const highest=Math.max(3,...days.map(d=>d.length));
    const card = detail===undefined ? undefined : words.find(w=>w.text===detail);
    const [limit,setLimit]=useState(50);
    return <>
        <div className="planbar">
            <button className="subbtn" onClick={close}><Icon name="back" size={16}/>{t('collectionTitle')}</button>
            <button className="subbtn" onClick={()=>setRules(true)}><Icon name="help" size={17}/>{msg('Rules')}</button>
        </div>
        <section className="hero">
            <div className="text">
                <div className="date"><Icon name="date" size={16}/>{dateText(now)}　{weekday(now)}</div>
                <h1 className={count?'':'empty'}>{count?msg(remaining?'Left':'Today',count):t('xbNothing')}</h1>
                <p>{count?stats:isFinite(earliest)?msg('Wait',dueText(earliest,now)):''}</p>
                {count ? <button className="mainbtn start" onClick={()=>start(list)}>
                    {msg(remaining?'Resume':'Start')}<Icon name="arrow" size={19}/></button>
                    : <button className="mainbtn" onClick={close}>{t('collectionTitle')}<Icon name="arrow"/></button>}
            </div>
            <img className="art" src="/image/review-cat.svg" alt=""/>
        </section>
        <div className="columns">
            <section className="sheet queue">
                <div className="section-head"><h2><Icon name="layers" size={21}/>{msg('Plan')}<small className="cnt">{count}</small></h2>
                    <div className="select">
                        <select value={scope} disabled={!!remaining} aria-label={msg('Filter')} onChange={e=>setScope(e.target.value)}>
                            <option value="all">{msg('All')}</option>
                            {!!filterName && <option value="filtered">{msg('Filter')} · {filterName}</option>}
                            <option value="repeat">{msg('Frequent')}</option>
                            {[...articleNames].map(([url,title])=><option value={url} key={url}>{title}</option>)}
                        </select><Icon name="down" size={15}/>
                    </div>
                </div>
                {list.map(w=>{
                    const r=w.review;
                    const retry=missed(r);
                    const source=w.origin?.pageTitle||w.origin?.pageUrl||msg('EmptySource');
                    return <button className="entry" key={w.text} onClick={()=>setDetail(w.text)}>
                        <span className="name" dir="auto" title={w.text}>{w.text}</span>
                        <span className="meta" dir="auto" title={source}>{source}</span>
                        <span className="freq" title={msg('Thirty')}>{frequency(counts.get(wordKey(w.text)))}</span>
                        <span className={'pill '+(fresh(r)?'new':retry?'miss':'')}>
                            {r && !fresh(r)?retry?msg('Retry'):dueText(r.due,now):msg('New')}</span>
                        <Icon name="next" size={15}/>
                    </button>;
                })}
                {total>count && <p className="quiet">{msg('Backlog',total-count)}</p>}
                {!count && <div className="blank"><Icon name="paw" size={28}/><p>{t('xbNothing')}</p></div>}
            </section>
            <aside>
                <section className="sheet side">
                    <div className="section-head"><h2><Icon name="chart" size={19}/>{msg('Week')}</h2>
                        <small>{msg('Scheduled',days.reduce((sum,d)=>sum+d.length,0))}</small></div>
                    <div className="chart">{days.map((d,i)=>{
                        const at=localDay(now,i+1);
                        return <button key={at} className={d.length?'':'zero'} title={fullDate(at)} aria-label={fullDate(at)+' · '+msg('Scheduled',d.length)}
                            onClick={()=>{setLimit(50);setDay(i);}}>
                            <b>{d.length}</b><i style={{height:Math.max(3,60*d.length/highest)}}/>
                            <span>{i?weekday(at):msg('Tomorrow')}</span>
                        </button>;
                    })}</div>
                </section>
                {showSuggestions && <Suggestions words={words} counts={counts}/>}
            </aside>
        </div>
        {rules && <Modal title={t('xbReview')} close={()=>setRules(false)}>
            <article><p>{msg('Guide')}</p><p>{msg('Keys')}</p><p>{msg('Scale')}</p>
                <label><input type="checkbox" checked={showSuggestions} onChange={e=>{
                    setShowSuggestions(e.target.checked);
                    localStorage.setItem(suggestKey,e.target.checked?'on':'off');
                }}/>{msg('Suggest')}</label>
            </article>
        </Modal>}
        {card ? <Modal title={card.text} close={()=>setDetail(undefined)}><Details word={card} counts={counts} now={now}/></Modal>
            : day!==undefined && <Modal title={fullDate(localDay(now,day+1))} close={()=>setDay(undefined)}>
                {!days[day].length && <p>{msg('EmptyDay')}</p>}
                {days[day].slice(0,limit).map(w=><button key={w.text} className="peek" onClick={()=>setDetail(w.text)}>
                    <bdi>{w.text}</bdi><Icon name="next" size={16}/></button>)}
                {days[day].length>limit && <button className="subbtn" onClick={()=>setLimit(limit+50)}>+ {days[day].length-limit}</button>}
            </Modal>}
    </>;
}
