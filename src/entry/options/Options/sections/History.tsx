import { privacyDefaults, readPrivacy, type Privacy } from '../../../../public/lookup-policy';
import React from 'react';
import Switch from '../../../../components/Switch';
import { getMessage } from '../../../../public/i18n';
import { useOptions } from '../../../../public/react-use';
import { GetStorageKeys } from '../../../../types';
import HostList from '../../components/HostList';
import scOptions from '../../../../public/sc-options';

const useOptionsDependency: GetStorageKeys<
    'historyBlackListMode' |
    'historyHostList' |
    'rememberHistoryPanelStatus'
> = [
    'historyBlackListMode',
    'historyHostList',
    'rememberHistoryPanelStatus'
];

const History: React.FC = () => {
    const [privacy, setPrivacy] = React.useState(privacyDefaults);
    const [domain, setDomain] = React.useState('');
    const [invalid, setInvalid] = React.useState(false);
    React.useEffect(() => {
        if (location.hash === '#history') { document.getElementById('history')?.scrollIntoView(); }
        const refresh = () => { void readPrivacy().then(setPrivacy); };
        refresh();
        const listener = (changes: Record<string,chrome.storage.StorageChange>, area: string) => {
            if (area === 'local' && Object.keys(changes).some(key => key in privacyDefaults)) { refresh(); }
        };
        chrome.storage.onChanged.addListener(listener);
        return () => chrome.storage.onChanged.removeListener(listener);
    }, []);
    const change = (updates: Privacy) => {
        void chrome.storage.local.set({ ...updates, lookupEpoch: crypto.randomUUID() });
    };
    const {
        historyBlackListMode,
        historyHostList,
        rememberHistoryPanelStatus
    } = useOptions(useOptionsDependency);

    return (
        <div className='opt-section'>
            {([['lookupHistoryEnabled','lookupRecord'], ['lookupKeepSentence','xbSentenceOpt'],
                ['lookupShortUrl','xbShort'], ['localSpeechOnly','xbVoiceOnly'], ['localTranslationOnly','xbDeviceOnly']] as const)
                .map(([key,label])=><div className="opt-section-row" key={key}>
                    <Switch checked={privacy[key]} label={getMessage(label)} onChange={v=>change({[key]:v})} />
                </div>)}
            <p className="item-description">{getMessage('xbDeviceHelp')}</p>
            <div className="opt-section-row xb-exclusions">
                <strong>{getMessage('xbExcluded')}</strong>
                <form onSubmit={e=>{
                    e.preventDefault();
                    try {
                        const host = new URL(domain.includes('://') ? domain : 'https://' + domain).hostname.toLowerCase().replace(/\.$/, '');
                        if (!host || host.includes('*')) { setInvalid(true); return; }
                        change({lookupExcludedSites:[...new Set([...privacy.lookupExcludedSites,host])]});
                        setDomain(''); setInvalid(false);
                    } catch { setInvalid(true); }
                }}>
                    <input required placeholder="example.org" aria-label={getMessage('xbExcluded')} value={domain} onChange={e=>{setDomain(e.target.value);setInvalid(false);}} />
                    <button type="submit">{getMessage('wordAdd')}</button>
                </form>
                {invalid && <p role="alert">{getMessage('xbInvalidDomain')}</p>}
                {privacy.lookupExcludedSites.map(host=><button type="button" key={host} onClick={()=>change({lookupExcludedSites:privacy.lookupExcludedSites.filter(h=>h!==host)})}>{host} ×</button>)}
            </div>
            <h3>{getMessage('xbTemporary')}</h3>
            <div className='opt-section-row'>
                <Switch
                    label={getMessage('optionsRememberHistoryPanelStatus')}
                    checked={rememberHistoryPanelStatus}
                    onChange={v => scOptions.set({ rememberHistoryPanelStatus: v })}
                />
            </div>
            <div className='opt-section-row'>
                <div className='options-mode'>
                    {getMessage('optionsDomainfilter')}
                    <Switch
                        label={getMessage('optionsHistoryBlackListMode')}
                        checked={historyBlackListMode}
                        onChange={v => scOptions.set({ historyBlackListMode: v })}
                    />
                </div>
                <div className='mt10-ml30'>
                    <HostList
                        list={historyHostList}
                        updateList={list => scOptions.set({ historyHostList: list })}
                    />
                </div>
            </div>
        </div>
    );
};

export default History;
