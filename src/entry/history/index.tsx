import { spellings, wordKey } from '../../public/vocabulary';
import { returnLink } from '../../public/lookup-policy';
import scFile from '../../public/sc-file';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import DeskHeader from '../../components/DeskHeader';
import { getMessage } from '../../public/i18n';
import scIndexedDB, { DB_STORE_COLLECTION } from '../../public/sc-indexed-db';
import { lookupPronunciation } from '../../public/lookup-pronunciation';
import { useLookupSpeech } from './useLookupSpeech';
import {
    clearLookupHistory, deleteLookup, listLookupSites, lookupHistorySetting, queryLookups, saveLookupToCollection,
    type LookupCursor, type LookupEntry, type LookupPage
} from '../../public/lookup-history';
import './style.css';

const emptyPage: LookupPage = { entries: [], next: null };
const exactText = new URLSearchParams(location.search).get('text') ?? '';
const label = getMessage;
const twoDigits = (value: number) => String(value).padStart(2, '0');
const formatTime = (date: Date) => `${twoDigits(date.getMonth() + 1)}.${twoDigits(date.getDate())} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;

const pageHeading = ({ pageTitle, context }: LookupEntry) => pageTitle ?? label(
    context === 'window' ? 'lookupManualWindow' : context === 'popup' ? 'lookupManualPopup' : 'lookupPageWithoutTitle'
);

const PageLink: React.FC<{ entry: LookupEntry; className?: string; }> = ({ entry, className }) => entry.pageUrl ? (
    <a className={className} href={entry.pageUrl} target='_blank' rel='noopener noreferrer' title={entry.pageUrl}>
        {label('lookupOpenPage')} <span aria-hidden='true'>↗</span>
    </a>
) : null;

const LookupPhonetic: React.FC<{ entry: LookupEntry; }> = ({ entry }) => {
    const provided = entry.result.phonetic?.trim();
    const [fallback, setFallback] = useState<string>();
    const { text, result: { from } } = entry;

    useEffect(() => {
        if (provided) { return; }
        let active = true;
        void lookupPronunciation(text, from || '').then(value => {
            if (active) { setFallback(value); }
        }).catch(() => undefined);
        return () => { active = false; };
    }, [text, from, provided]);

    const value = provided || fallback;
    return value ? <span className='lookup-phonetic' title={label(provided ? 'lookupProvidedPhonetic' : 'lookupUsPhonetic')} dir='auto'>{value}</span> : null;
};

const LookupHistory: React.FC = () => {
    const [page, setPage] = useState<LookupPage>(emptyPage);
    const [saved, setSaved] = useState<Set<string>>(new Set());
    const [sites, setSites] = useState<string[]>([]);
    const [site, setSite] = useState('');
    const [input, setInput] = useState('');
    const [search, setSearch] = useState('');
    const [mode, setMode] = useState<'page' | 'time'>('page');
    const [enabled, setEnabled] = useState(true);
    const [loading, setLoading] = useState(true);
    const [writing, setWriting] = useState(false);
    const [error, setError] = useState(false);
    const requestNumber = useRef(0);
    const controller = useRef<AbortController | null>(null);
    const [changed, setChanged] = useState(false);
    const { speak, playing, speechError } = useLookupSpeech();

    const refreshMeta = useCallback(async () => {
        const [nextSites, settings] = await Promise.all([
            listLookupSites(), chrome.storage.local.get({ [lookupHistorySetting]: true })
        ]);
        setSites(nextSites);
        setSite(current => current && !nextSites.includes(current) ? '' : current);
        setEnabled(!!settings[lookupHistorySetting]);
    }, []);

    const load = useCallback(async (before?: LookupCursor) => {
        const request = ++requestNumber.current;
        setLoading(true);
        setError(false);
        controller.current?.abort();
        controller.current = new AbortController();
        if (!before) { setChanged(false); }
        try {
            const next = await queryLookups({ site, search, text: exactText, before, signal: controller.current.signal });
            if (request !== requestNumber.current) { return; }
            const keys = [...new Set(next.entries.flatMap(entry => spellings(entry.text)))];
            const values = await scIndexedDB.getAllByQueries(DB_STORE_COLLECTION, keys);
            if (request !== requestNumber.current) { return; }
            setSaved(current => {
                const updated = before ? new Set(current) : new Set<string>();
                values.forEach(value => { if (value) { updated.add(wordKey(value.text)); } });
                return updated;
            });
            setPage(current => before ? { entries: [...current.entries, ...next.entries], next: next.next } : next);
        }
        catch { if (request === requestNumber.current) { setError(true); } }
        finally { if (request === requestNumber.current) { setLoading(false); } }
    }, [site, search]);

    useEffect(() => {
        const timer = window.setTimeout(() => setSearch(input), 105);
        return () => window.clearTimeout(timer);
    }, [input]);

    useEffect(() => {
        void load();
        return () => { requestNumber.current += 1; controller.current?.abort(); };
    }, [load]);

    useEffect(() => {
        let live = true;
        const listener = (changes: Record<string,chrome.storage.StorageChange>, area: string) => {
            if (area !== 'local') { return; }
            if (changes[lookupHistorySetting]) { setEnabled(!!changes[lookupHistorySetting].newValue); }
            if (changes['xb:lookup-history']) {
                if (!page.entries.length) { void load(); }
                else { setChanged(true); }
                void refreshMeta().catch(() => setError(true));
            }
            if (changes['xb:word-list']) {
                const keys = [...new Set(page.entries.flatMap(row => spellings(row.text)))];
                void scIndexedDB.getAllByQueries(DB_STORE_COLLECTION, keys).then(values => {
                    if (live) { setSaved(new Set(values.flatMap(v=>v?[wordKey(v.text)]:[]))); }
                }).catch(()=>setError(true));
            }
        };
        chrome.storage.onChanged.addListener(listener);
        return () => { live=false; chrome.storage.onChanged.removeListener(listener); };
    }, [page.entries, refreshMeta, load]);

    useEffect(() => { void refreshMeta().catch(() => setError(true)); }, [refreshMeta]);

    const groups = useMemo(() => {
        const pages = new Map<string, LookupEntry[]>();
        for (const entry of page.entries) {
            const group = entry.pageUrl ?? entry.context;
            const items = pages.get(group);
            if (items) { items.push(entry); }
            else { pages.set(group, [entry]); }
        }
        return pages;
    }, [page.entries]);

    const update = async (operation: () => Promise<void>) => {
        setWriting(true);
        setError(false);
        try { await operation(); }
        catch { setError(true); }
        finally { setWriting(false); }
    };

    const renderRow = (entry: LookupEntry, showPage: boolean) => {
        const when = new Date(entry.createdAt);
        const isSpeaking = playing === entry.id;
        const speechAction = label(isSpeaking ? 'lookupStopSpeech' : 'lookupSpeak');
        return (
            <li className='lookup-record' key={entry.id}>
                <div className='lookup-record-word'>
                    <div className='lookup-word-line'>
                        <strong dir='auto'>{entry.text}</strong>
                        <button type='button' className='lookup-speech' aria-pressed={isSpeaking}
                            aria-label={speechAction + ' ' + entry.text} onClick={() => speak(entry)}>{speechAction}</button>
                    </div>
                    <LookupPhonetic entry={entry} />
                    {showPage && <span className='lookup-record-origin'>
                        {entry.pageUrl ? <a href={entry.pageUrl} target='_blank' rel='noopener noreferrer'>{pageHeading(entry)}</a> : pageHeading(entry)}
                    </span>}
                </div>
                <div className='lookup-record-translation' dir='auto'>{entry.result.result.join(' ')}
                    {entry.sentence && <small className="lookup-context">{entry.sentence}</small>}
                    {entry.pageUrl && <a className="lookup-jump" href={returnLink(entry.pageUrl,entry.sentence || entry.text)}
                        target="_blank" rel="noopener noreferrer">{label('xbLocate')} ↗</a>}
                </div>
                <time dateTime={when.toISOString()} title={when.toLocaleString()}>{formatTime(when)}</time>
                <div className='lookup-record-actions'>
                    {saved.has(wordKey(entry.text)) ? <span className='lookup-record-saved'><span aria-hidden='true'>✓</span> {label('lookupSaved')}</span> : (
                        <button type='button' className='lookup-save' disabled={writing} onClick={() => void update(async () => {
                            if (!await saveLookupToCollection(entry.id)) { throw new Error('Missing lookup record'); }
                            setSaved(current => new Set([...current, wordKey(entry.text)]));
                        })}>{label('lookupSaveWord')}</button>
                    )}
                    <button type='button' className='lookup-delete' title={label('lookupDelete')} aria-label={label('lookupDelete')} disabled={writing}
                        onClick={() => void update(async () => {
                            await deleteLookup(entry.id);
                            setPage(current => ({ ...current, entries: current.entries.filter(item => item.id !== entry.id) }));
                            await refreshMeta();
                        })}>×</button>
                </div>
            </li>
        );
    };

    return (
        <>
            <DeskHeader current='history' />
            <main className='lookup-workspace' aria-label={label('lookupTitle')}>
                {exactText && <div className='lookup-word-filter'>
                    <strong dir='auto'>{exactText}</strong><a href='history.html'>{label('lookupBackAll')}</a>
                </div>}
                <div className='lookup-filters'>
                    <input type='search' value={input} onChange={event => setInput(event.target.value)}
                        placeholder={label('lookupSearch')} aria-label={label('lookupSearch')} />
                    <select value={site} onChange={event => setSite(event.target.value)} aria-label={label('lookupAllSites')}>
                        <option value=''>{label('lookupAllSites')}</option>
                        {sites.map(domain => <option key={domain} value={domain}>{domain}</option>)}
                    </select>
                    <div className='lookup-mode'>
                        <button type='button' aria-pressed={mode === 'page'} onClick={() => setMode('page')}>{label('lookupByPage')}</button>
                        <button type='button' aria-pressed={mode === 'time'} onClick={() => setMode('time')}>{label('lookupByTime')}</button>
                    </div>
                </div>
                <div className='lookup-management'>
                    <label className='lookup-setting'>
                        <input type='checkbox' checked={enabled} disabled={writing} onChange={event => {
                            const checked = event.target.checked;
                            void update(async () => {
                                await chrome.storage.local.set({ [lookupHistorySetting]: checked, lookupEpoch: crypto.randomUUID() });
                                setEnabled(checked);
                            });
                        }} />
                        {label('lookupRecord')}
                    </label>
                    <a className="lookup-quiet" href="options.html#history" target="_blank" rel="noopener noreferrer">{label('xbPrivacy')}</a>
                    <button type="button" className="lookup-quiet" disabled={writing} onClick={()=>void update(async()=>{
                        if (window.confirm(label('xbBackupWarning'))) {
                            scFile.saveAs(await scIndexedDB.getAll('lookup-history'), 'xiaobu-history');
                        }
                    })}>{label('xbBackup')}</button>
                    <button type='button' className='lookup-quiet' disabled={writing} onClick={() => {
                        if (!window.confirm(label('lookupConfirmClear'))) { return; }
                        void update(async () => { await clearLookupHistory(); await refreshMeta(); await load(); });
                    }}>{label('lookupClear')}</button>
                </div>
                {changed && <button type="button" className="xb-refresh" onClick={() => { void load(); window.scrollTo(0,0); }}>{label('xbRefresh')}</button>}
                {error && <p className='lookup-error' role='alert'>{label('lookupFailure')}</p>}
                {speechError && <p className='lookup-error' role='alert'>{label('lookupSpeechError')}</p>}
                {!page.entries.length && !error && <div className='lookup-empty' role='status'>
                    <img src='/image/icon-128.png' width='80' height='80' alt='' />
                    <p>{label(loading ? 'lookupLoading' : search || site || exactText ? 'lookupNoMatches' : 'lookupEmpty')}</p>
                </div>}
                {mode === 'page' ? [...groups].map(([key, entries]) => (
                    <section className='lookup-card' key={key}>
                        <header className='lookup-card-heading'>
                            <div><h2>{pageHeading(entries[0])}</h2>{entries[0].site && <p>{entries[0].site}</p>}</div>
                            <PageLink entry={entries[0]} />
                        </header>
                        <ul>{entries.map(entry => renderRow(entry, false))}</ul>
                    </section>
                )) : page.entries.length > 0 && <section className='lookup-card'><ul>{page.entries.map(entry => renderRow(entry, true))}</ul></section>}
                {page.next && <button type='button' className='lookup-load' disabled={loading} onClick={() => {
                    if (page.next) { void load(page.next); }
                }}>{label(loading ? 'lookupLoading' : 'lookupLoadMore')}</button>}
            </main>
        </>
    );
};

document.documentElement.lang = chrome.i18n.getUILanguage();
document.title = `${label('lookupTitle')} · ${label('brandName')}`;
const root = document.getElementById('root');
if (root) { createRoot(root).render(<LookupHistory />); }
