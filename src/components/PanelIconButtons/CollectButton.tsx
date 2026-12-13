import React, {useEffect,useState} from 'react';
import {getMessage as t} from '../../public/i18n';
import {useAppSelector} from '../../public/react-use';
import {sendAddToCollection,sendIsCollected,sendRemoveFromCollection,tagCollectedWord,type IsCollectResponse} from '../../public/send';
import {confirmEdit,getActiveOrigin} from '../../public/react-use/useLookupCapture';
import IconFont from '../IconFont';
import PanelIconButtonWrapper from './PanelIconButtonWrapper';
import { createPortal } from 'react-dom';
import { Pronunciations } from '../Phonetic';
import scOptions from '../../public/sc-options';

type CollectProps = { details?: HTMLDivElement | null };
const CollectButton = ({details}: CollectProps) => {
    const {text,translations,lookupSequence} = useAppSelector(state=>state.translation);
    const [info,setInfo]=useState<Extract<IsCollectResponse,{isCollected:boolean}>>();
    const [undo,setUndo]=useState<{text:string;date:number}>();
    const [status,setStatus]=useState<'busy'|'failed'>();
    const [tag, setTag] = useState('');
    const [tagging, setTagging] = useState(false);
    const [addedTags, setAddedTags] = useState<string[]>([]);
    useEffect(()=>{
        let live=true;
        setInfo(undefined);setUndo(undefined);setStatus(undefined);
        if (!text) {return;}
        const refresh = () => {
            void sendIsCollected(text).then(value=>{
                if (live && 'isCollected' in value) { setInfo(value); }
            });
        };
        refresh();
        const onChange=(changes:Record<string,chrome.storage.StorageChange>,area:string)=>{
            if(area==='local'&&changes['xb:word-list']) {refresh();}
        };
        chrome.storage.onChanged.addListener(onChange);
        return ()=>{live=false;chrome.storage.onChanged.removeListener(onChange);};
    },[text,lookupSequence]);
    useEffect(()=>{
        if(!undo){return;}
        const timer=window.setTimeout(()=>setUndo(undefined),5500);
        return ()=>clearTimeout(timer);
    },[undo]);
    const finished=translations.filter(item=>item.translateRequest.status==='finished');
    const request=finished[0]?.translateRequest;
    const result=request?.status==='finished'?request.result:undefined;
    const isEnglish = /^en(?:[-_]|$)/i.test(result?.from ?? '');
    const options = scOptions.getInit().displayOfTranslation;
    const showIPA = isEnglish ? options.phonetic : options.phonetic_nonEnglish;
    const dictionary = isEnglish ? info?.phonetic : undefined;
    const stats = info?.activity;
    const saved=!!info?.isCollected;
    const activity = stats ? t('lookupRecent') + ' · ' + stats.recent + ' ' + t('xbTimes') + ' · ' +
        stats.days + ' ' + t('xbDayUnit') + '　' + t('xbLast') + ' ' + new Date(stats.latest).toLocaleDateString() : '';
    const label=t(saved?'contentUpdateToCollection':'contentAddToCollection') + (activity ? '\n' + activity : '');
    const disabled=!info || !result || status==='busy';
    const save=async()=>{
        if(disabled){return;}
        setStatus('busy');
        confirmEdit();
        const origin=await getActiveOrigin();
        const response=await sendAddToCollection(text,finished,origin??undefined);
        if(!('saved' in response) || !response.saved){ setStatus('failed');return; }
        setInfo(prev=>prev?.text===text?{...prev,isCollected:true,savedText:response.text}:prev);
        setStatus(undefined);
        if(response.added){setUndo({text:response.text,date:response.date});}
    };
    const remove=async()=>{
        if(!undo){return;}
        const res=await sendRemoveFromCollection(undo.text,undo.date);
        if(!('saved' in res)||!res.saved){setStatus('failed');}
        else{setInfo(prev=>prev&&{...prev,isCollected:false});}
        setUndo(undefined);
    };
    const addTag = async () => {
        const name = tag.trim();
        if (!name || !info?.savedText || status === 'busy') { return; }
        setStatus('busy');
        const res = await tagCollectedWord(info.savedText, name);
        if (!('saved' in res) || !res.saved) { setStatus('failed'); return; }
        setStatus(undefined);
        setUndo(undefined);
        setTag('');
        setTagging(false);
        setAddedTags(previous => [...new Set([...previous, name])]);
    };
    const btn=<PanelIconButtonWrapper title={label} iconGrey={!saved} disabled={disabled} onClick={()=>void save()}>
        <IconFont iconName="#icon-collect"/>
    </PanelIconButtonWrapper>;
    const feedback=<>{undo && <button type="button" className="xb-undo" onClick={()=>void remove()}>{t('collectionUndo')}</button>}
        {status==='failed'&&<span role="alert" title={t('lookupFailure')}>⚠ {t('lookupFailure')}</span>}</>;
    if (details === undefined) { return <>{btn}{feedback}</>; }
    return <>{btn}{details && text && createPortal(<>
        {result && showIPA && (result.phonetic || dictionary) && <div className="xb-pronunciation">
            <Pronunciations text={text} from={result.from} source={finished[0].source}
                provided={result.phonetic} dictionary={dictionary} />
        </div>}
        <div className="xb-actions">
            {feedback}
            {saved && !tagging && <button type="button" className="xb-tag" onClick={()=>setTagging(true)}>＋ {t('collectionAddTag')}</button>}
        </div>
        {saved && !!addedTags.length && <div className="xb-added-tags" role="status">{addedTags.map(item=>'#'+item).join('　')}</div>}
        {saved && tagging && <form className="xb-tag-form" onSubmit={e=>{ e.preventDefault(); void addTag(); }}>
            <input autoFocus maxLength={40} value={tag} onChange={e=>setTag(e.target.value)}
                aria-label={t('collectionEnterTagName')} placeholder={t('collectionEnterTagName')} />
            <button type="submit" disabled={!tag.trim() || status==='busy'}>{t('wordAdd')}</button>
            <button type="button" aria-label={t('xbClose')} onClick={()=>setTagging(false)}>×</button>
        </form>}
    </>, details)}</>;
};
// Scope edits, timers and asynchronous save feedback to one lookup.
const LookupCollectionButton = (props: CollectProps) => {
    const sequence = useAppSelector(state => state.translation.lookupSequence);
    return <CollectButton key={sequence} {...props} />;
};
export default LookupCollectionButton;
