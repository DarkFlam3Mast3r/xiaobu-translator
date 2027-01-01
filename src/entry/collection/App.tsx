import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import scIndexedDB, { DB_STORE_COLLECTION, StoreCollectionValue } from '../../public/sc-indexed-db';
import TagSetContext from './TagSetContext';
import DeskHeader from '../../components/DeskHeader';
import { mergeVocabulary, reviewOrder, wordKey } from '../../public/vocabulary';
import { useActivity } from './useActivity';
import { Review } from './Review';
import { Context, useReviewTime } from './StudyParts';
import { cleanReview } from '../../public/study';
import { Phonetic } from '../../components/Phonetic';
import { getMessage } from '../../public/i18n';
import SearchField from './components/SearchField';
import Checkbox from '../../components/Checkbox';
import Button from '../../components/Button';
import IconFont from '../../components/IconFont';
import ConfirmDelete from './components/ConfirmDelete';
import ManageTags from './components/ManageTags';
import scFile from '../../public/sc-file';
import { checkResultFromCustomSource } from '../../public/translate/custom/check-result';
import CollectionValueCard from './components/CollectionValueCard';
import TranslationsContainer from './components/TranslationsContainer';

const Collection: React.FC = () => {
    const [collectionValues, setCollectionValues] = useState<StoreCollectionValue[]>([]);
    const [currentValue, setCurrentValue] = useState<StoreCollectionValue>();
    const [checked, setChecked] = useState<Set<string>>(new Set());
    const [search, setSearch] = useState('');
    const [orderIndicate, setOrderIndicate] = useState(0); // 0/1: date, 2/3: text, 4: frequency.
    const {counts, ready} = useActivity();
    const [review,setReview] = useState(false);
    const now = useReviewTime(collectionValues);
    const editStamp = useRef('');
    const reviewed = (word: StoreCollectionValue) => {
        setCollectionValues(values => values.map(w => w.text === word.text ? word : w));
        setCurrentValue(w => w?.text === word.text ? word : w);
    };
    const [site, setSite] = useState('');
    const [article, setArticle] = useState('');
    const list = useRef<HTMLDivElement>(null);
    const [scroll,setScroll] = useState(0);
    const [height,setHeight] = useState(800);
    const [error,setError] = useState(false);
    const [loaded,setLoaded] = useState(false);
    const request = useRef(0);
    const sources = useMemo(() => {
        const pages = new Map<string, { host: string; title: string }>();
        for (const word of collectionValues) {
            const url = word.origin?.pageUrl;
            if (url && !pages.has(url)) {
                try {
                    pages.set(url, { host: new URL(url).hostname, title: word.origin?.pageTitle || url });
                } catch { /* Ignore malformed URLs in legacy files. */ }
            }
        }
        return pages;
    }, [collectionValues]);
    const sites = useMemo(() => [...new Set([...sources.values()].map(page => page.host))].sort(), [sources]);
    const activeSite = sites.includes(site) ? site : '';
    const articles = useMemo(() => new Map([...sources].filter(([, page]) =>
        !activeSite || page.host === activeSite)), [sources, activeSite]);
    const activeArticle = articles.has(article) ? article : '';
    const [deleteList, setDeleteList] = useState<null | string[]>(null);
    const [checkedTagSet, setCheckedTagSet] = useState<Set<string>>(new Set());

    const lastTagSetRef = useRef<Set<string>>(new Set());

    const tagSet = useMemo(() => {
        const lastTags = new Set([...lastTagSetRef.current]);

        collectionValues.forEach(value => value.tags?.forEach(tag => lastTags.add(tag)));

        const nextTags = new Set([...lastTags].sort());

        lastTagSetRef.current = nextTags;

        return nextTags;
    }, [collectionValues]);

    const refreshCollectionValues = useCallback(() => {
        const token = ++request.current;
        void scIndexedDB.getAll(DB_STORE_COLLECTION).then(data => {
            if (token !== request.current) { return; }
            setCollectionValues(data);
            setCurrentValue(old=>old && data.find(item=>item.text===old.text));
            setError(false); setLoaded(true);
        }).catch(()=>setError(true));
    }, []);

    const updateCurrentValue = useCallback(() => {
        const currentValueText = currentValue?.text;

        if (!currentValueText) { return; }

        void scIndexedDB.get(DB_STORE_COLLECTION, currentValueText).then((next) => {
            if (!next) { return; }
            setCurrentValue(value => value?.text === next.text ? next : value);
            setCollectionValues(values => values.map(value => value.text === next.text ? next : value));
        });
    }, [currentValue]);

    useEffect(() => {
        refreshCollectionValues();
        const listener = (changes: Record<string,chrome.storage.StorageChange>, area:string)=>{
            if (area==='local' && changes['xb:collection'] && changes['xb:collection'].newValue !== editStamp.current) { refreshCollectionValues(); }
        };
        chrome.storage.onChanged.addListener(listener);
        return ()=>chrome.storage.onChanged.removeListener(listener);
    }, [refreshCollectionValues]);

    useEffect(()=>{
        const node=list.current;
        if (!node) { return; }
        const observer = new ResizeObserver(()=>{if(node.clientHeight){setHeight(node.clientHeight);}});
        observer.observe(node);
        return ()=>observer.disconnect();
    },[review]);
    useEffect(()=>{
        if(list.current){list.current.scrollTop=0;}
        setScroll(0);
    },[activeSite,activeArticle,search,checkedTagSet,orderIndicate,review]);

    const filteredValues = useMemo(() => {
        const lowerCaseSearch = search.toLowerCase();
        let nextFilteredValues = lowerCaseSearch ? collectionValues.filter(value =>
            [value.text, value.note, value.origin?.pageTitle, value.origin?.sentence, ...(value.tags ?? [])]
                .some(part => part?.toLowerCase().includes(lowerCaseSearch)) || value.translations.some(({ translateRequest }) =>
                translateRequest.status === 'finished' && translateRequest.result.result.some(part => part.toLowerCase().includes(lowerCaseSearch)))) : [...collectionValues];

        if (activeArticle) {
            nextFilteredValues = nextFilteredValues.filter(v => v.origin?.pageUrl === activeArticle);
        } else if (activeSite) {
            nextFilteredValues = nextFilteredValues.filter(v => !!v.origin?.pageUrl && articles.has(v.origin.pageUrl));
        }
        if (checkedTagSet.size > 0) {
            const checkedTags = [...checkedTagSet];
            nextFilteredValues = nextFilteredValues.filter(value => value.tags?.length && checkedTags.every(tagName => value.tags?.includes(tagName)));
        }

        if (orderIndicate === 0) {
            nextFilteredValues.sort((a, b) => (b.date - a.date));
        }
        else if (orderIndicate === 1) {
            nextFilteredValues.sort((a, b) => (a.date - b.date));
        }
        else if (orderIndicate === 2) {
            nextFilteredValues.reverse();
        }
        else if (orderIndicate === 4) {
            nextFilteredValues.sort((a,b)=>reviewOrder(a,b,counts));
        }

        return nextFilteredValues;
    }, [collectionValues, search, orderIndicate, checkedTagSet, counts, activeSite, activeArticle, articles]);

    const checkedValues = filteredValues.filter(value => checked.has(value.text));
    const checkedLength = checkedValues.length;
    const currentCount = currentValue && counts.get(wordKey(currentValue.text));
    const entryHeight=98;
    const start=Math.max(0,Math.min(Math.floor(scroll/entryHeight)-4, filteredValues.length-1));
    const visible=filteredValues.slice(start,start+Math.ceil(height/entryHeight)+9);
    const first=currentValue?.translations[0]?.translateRequest;
    const original=first?.status==='finished' ? first.result : undefined;

    useEffect(() => {
        const onMessage = (request: unknown, _sender: chrome.runtime.MessageSender, sendResponse: (info: unknown) => void) => {
            if (request === 'Are you collection page?') {
                chrome.tabs.getCurrent().then((tab) => {
                    if (tab) {
                        sendResponse({ tabId: tab.id, windowId: tab.windowId });

                        refreshCollectionValues();
                    }
                    else {
                        sendResponse(null);
                    }
                });

                return true;
            }
        };
        chrome.runtime.onMessage.addListener(onMessage);
        return () => chrome.runtime.onMessage.removeListener(onMessage);
    }, [refreshCollectionValues]);

    const dueCount = useMemo(() => filteredValues.reduce((n,w) => n + Number(!w.review || w.review.due <= now), 0), [filteredValues,now]);
    if (review) {
        return <div className="collection">
            <DeskHeader current="review" onBack={()=>setReview(false)}/>
            <Review words={collectionValues} filtered={filteredValues} counts={counts} now={now}
                filterName={articles.get(activeArticle)?.title || activeSite || search || [...checkedTagSet].join(' · ')}
                saveStamp={editStamp} updated={reviewed} refresh={refreshCollectionValues} close={()=>setReview(false)}/>
        </div>;
    }
    return (
        <TagSetContext.Provider value={tagSet}>
            <div className='collection'>
                <DeskHeader current='collection' />
                <div className='navbar'>
                    <div className='navbar-center'>
                        <SearchField
                            search={search}
                            setSearch={setSearch}
                            checkedTagSet={checkedTagSet}
                            setCheckedTagSet={setCheckedTagSet}
                        />
                    </div>
                    <select className="xb-site" aria-label={getMessage('lookupAllSites')} value={activeSite}
                        onChange={e => { setSite(e.target.value); setArticle(''); }}>
                        <option value="">{getMessage('lookupAllSites')}</option>
                        {sites.map(host=><option key={host}>{host}</option>)}
                    </select>
                    <select className="xb-article" aria-label={getMessage('xbArticle')} value={activeArticle}
                        title={articles.get(activeArticle)?.title || getMessage('xbArticle')}
                        onChange={e => setArticle(e.target.value)}>
                        <option value="">{getMessage('xbArticle')}</option>
                        {[...articles].map(([url, page]) => <option key={url} value={url} title={url}>{page.title}</option>)}
                    </select>
                    <button className="xb-review" type="button" disabled={!ready || !loaded} onClick={()=>setReview(true)}>
                        {getMessage('xbReview')}{loaded && dueCount > 0 ? ' · ' + dueCount : ''}</button>
                </div>
                {error && <p role="alert">{getMessage('lookupFailure')}</p>}
                <div className='toolbar'>
                    <div className='toolbar-wrapper'>
                        <div className='toolbar-wrapper__left'>
                            <Checkbox
                                checked={checkedLength > 0 && checkedLength === filteredValues.length}
                                indeterminate={checkedLength > 0}
                                onChange={() => setChecked(checkedLength > 0 ? new Set() : new Set(filteredValues.map(value => value.text)))}
                            />
                            {checkedLength > 0 ? <>
                                <Button
                                    variant='icon'
                                    onClick={() => setDeleteList(checkedValues.map(value => value.text))}
                                >
                                    <IconFont
                                        iconName='#icon-MdDelete'
                                        style={{fontSize: '24px'}}
                                    />
                                </Button>
                                {deleteList && <ConfirmDelete
                                    deleteList={deleteList}
                                    drawerTitle={getMessage('collectionConfirmingDelete')}
                                    onCancel={() => {
                                        setDeleteList(null);
                                    }}
                                    onClose={() => {
                                        setDeleteList(null);
                                    }}
                                    onConfirm={() => {
                                        setDeleteList(null);
                                        setChecked(new Set());
                                        if (currentValue && deleteList.includes(currentValue.text)) { setCurrentValue(undefined); }
                                        deleteList?.length > 0 && scIndexedDB.delete(DB_STORE_COLLECTION, deleteList).then(() => refreshCollectionValues());
                                    }}
                                />}
                            </> : <>
                                <Button
                                    variant='icon'
                                    onClick={() => refreshCollectionValues()}
                                >
                                    <IconFont
                                        iconName='#icon-refresh'
                                        style={{fontSize: '24px'}}
                                    />
                                </Button>
                                <button type='button' className='collection-frequency' aria-pressed={orderIndicate === 4} title={getMessage('lookupRecent')}
                                    onClick={() => setOrderIndicate(value => value === 4 ? 0 : 4)}>{getMessage('lookupFrequent')}</button>
                                <Button
                                    variant='text'
                                    onClick={() => setOrderIndicate(v => v === 3 ? 2 : 3)}
                                >
                                    <span className='order-btn__content'>
                                        {getMessage('wordText')}
                                        <span className='order-btn__content__icons'>
                                            <IconFont
                                                iconName='#icon-GoChevronDown'
                                                style={{transform: 'rotate(180deg)', ...(orderIndicate !== 3 ? { opacity: 0.3 } : undefined)}}
                                            />
                                            <IconFont
                                                iconName='#icon-GoChevronDown'
                                                style={orderIndicate !== 2 ? { opacity: 0.3 } : undefined}
                                            />
                                        </span>
                                    </span>
                                </Button>
                                <Button
                                    variant='text'
                                    onClick={() => setOrderIndicate(v => v === 1 ? 0 : 1)}
                                >
                                    <span className='order-btn__content'>
                                        {getMessage('wordDate')}
                                        <span className='order-btn__content__icons'>
                                            <IconFont
                                                iconName='#icon-GoChevronDown'
                                                style={{transform: 'rotate(180deg)', ...(orderIndicate !== 1 ? { opacity: 0.3 } : undefined)}}
                                            />
                                            <IconFont
                                                iconName='#icon-GoChevronDown'
                                                style={orderIndicate !== 0 ? { opacity: 0.3 } : undefined}
                                            />
                                        </span>
                                    </span>
                                </Button>
                            </>}
                        </div>
                        <div className='toolbar-wrapper__right'>
                            <ManageTags
                                onTagDeleted={(tagName) => {
                                    lastTagSetRef.current.delete(tagName);
                                        refreshCollectionValues();
                                        updateCurrentValue();
                                }}
                                collectionValues={collectionValues}
                            />
                            <Button
                                variant='text'
                                onClick={async () => {
                                    const data = await scIndexedDB.getAll(DB_STORE_COLLECTION);

                                    scFile.saveAs(data, 'collection');
                                }}
                            >
                                <IconFont
                                    iconName='#icon-export'
                                    style={{fontSize: '24px', marginRight: '5px'}}
                                />
                                {getMessage('collectionExportCollection')}
                            </Button>
                            <Button
                                variant='text'
                                onClick={async () => {
                                    scFile.open(async (file) => {
                                        try {
                                            let values = await scFile.read(file);

                                            if (!Array.isArray(values)) { throw Error('FORMAT'); }
                                            const originalCount=values.length;

                                            const isObject = (value: any) => {
                                                return !!value && typeof value === 'object' && !Array.isArray(value);
                                            };

                                            values = values.filter((item) => {
                                                if (!isObject(item)) { return false; }
                                                if (typeof item.date !== 'number' || typeof item.text !== 'string' || !item.text) { return false; }
                                                if (!Array.isArray(item.translations)) { return false; }
                                                if (Object.hasOwn(item, 'note') && typeof item.note !== 'string') { return false; }
                                                if (Object.hasOwn(item, 'tags')) {
                                                    if (!Array.isArray(item.tags) || (item.tags as any[]).findIndex(v => typeof v !== 'string') !== -1) { return false; }
                                                }
                                                const found = (item.translations as any[]).findIndex((value) => {
                                                    if (!isObject(value)) { return true; }
                                                    if (typeof value.source !== 'string' || !value.source) { return true; }
                                                    if (!isObject(value.translateRequest)) { return true; }
                                                    if (value.translateRequest.status !== 'finished') { return true; }
                                                    try {
                                                        checkResultFromCustomSource(value.translateRequest.result);
                                                        if (typeof value.translateRequest.result.text !== 'string') { return true; }
                                                    }
                                                    catch {
                                                        return true;
                                                    }
                                                    return false;
                                                }) !== -1;
                                                if (found) { return false; }
                                                if (item.origin && (!isObject(item.origin) ||
                                                    (item.origin.sentence !== undefined && typeof item.origin.sentence !== 'string') ||
                                                    (item.origin.pageTitle !== undefined && typeof item.origin.pageTitle !== 'string'))) {return false;}
                                                if (item.review !== undefined) {
                                                    const review = cleanReview(item.review);
                                                    if (!review) { return false; }
                                                    item.review = review;
                                                }
                                                return true;
                                            });

                                            const existing=new Set(await scIndexedDB.getAllKeys(DB_STORE_COLLECTION));
                                            let added=0;
                                            for(const item of values){ if(!existing.has(item.text)){added++;existing.add(item.text);} }
                                            if (window.confirm(getMessage('xbMerge')+'\n'+added+' / '+(values.length-added)+' / '+(originalCount-values.length))) {
                                                await mergeVocabulary(values);
                                            }
                                        }
                                        catch { setError(true); }
                                    });
                                }}
                            >
                                <IconFont
                                    iconName='#icon-import'
                                    style={{fontSize: '24px', marginRight: '5px'}}
                                />
                                {getMessage('collectionImportCollection')}
                            </Button>
                        </div>
                    </div>
                </div>
                <div style={{height: '2px'}}></div>
                <div className={'container'+(currentValue?' has-word':'')}>
                    <div className='left' ref={list} onScroll={e=>setScroll(e.currentTarget.scrollTop)}>
                        <div className='cards' style={{height:filteredValues.length*entryHeight}}>
                            {visible.map((collectionValue,i) => (<div
                                style={{top:(start+i)*entryHeight, height:entryHeight}}
                                key={collectionValue.text}
                                className={'cards__item'+(currentValue?.text===collectionValue.text?' selected':'')}
                            >
                                <Checkbox
                                    checked={checked.has(collectionValue.text)}
                                    onChange={selected => setChecked(value => {
                                        const next = new Set(value);
                                        if (selected) { next.add(collectionValue.text); }
                                        else { next.delete(collectionValue.text); }
                                        return next;
                                    })}
                                />
                                <div role="button" tabIndex={0} onKeyDown={e=>{
                                    if(e.key==='Enter'||e.key===' '){e.preventDefault(); setCurrentValue(collectionValue);}
                                }} className='card-wrapper' onClick={() => setCurrentValue(collectionValue)}>
                                    <CollectionValueCard collectionValue={collectionValue} count={counts.get(wordKey(collectionValue.text))} />
                                </div>
                            </div>))}
                            {loaded && filteredValues.length === 0 && <div className='no-record'>{getMessage('contentNoRecord')}</div>}
                        </div>
                    </div>
                    <div className='main'>
                        {!currentValue && <div className="xb-select-hint"><img src="/image/icon-128.png" alt="" width="74" height="74"/><p>{getMessage('xbChoose')}</p></div>}
                        {currentValue && <>
                            <button className="xb-mobile-back" type="button" onClick={()=>setCurrentValue(undefined)}>← {getMessage('collectionTitle')}</button>
                            <div className='collection-lookup-stats'>
                                <span>{getMessage('lookupTotal')} <strong>{ready ? currentCount?.total ?? 0:'…'}</strong></span>
                                <span>{getMessage('lookupRecent')} <strong>{ready ? currentCount?.recent ?? 0:'…'}</strong></span>
                                <span>{getMessage('xbDays')} <strong>{ready ? currentCount?.days ?? 0:'…'}</strong></span>
                                <a href={`history.html?text=${encodeURIComponent(currentValue.text)}`}>{getMessage('lookupTitle')} ↗</a>
                            </div>
                            <div className="xb-word-title">
                                <h1 className="translations-container__title" dir="auto">{currentValue.text}</h1>
                                {original && <Phonetic key={currentValue.text} text={currentValue.text} from={original.from}
                                    source={currentValue.translations[0].source} provided={original.phonetic} />}
                            </div>
                            <Context word={currentValue}/>
                            <TranslationsContainer key={currentValue.text} collectionValue={currentValue} updateCurrentValue={updateCurrentValue} />
                        </>}
                    </div>
                </div>
            </div>
        </TagSetContext.Provider>
    );
};

export default Collection;
