import React from 'react';
import CloudSync from './CloudSync';
import Button from '../../../../components/Button';
import { getMessage } from '../../../../public/i18n';
import { sendSyncSettingsToOtherBrowsers } from '../../../../public/send';
import BetaIcon from '../../components/BetaIcon';
import FileSync from '../../components/FileSync';

type SyncSettingsProps = Record<string, never>;

const SyncSettings: React.FC<SyncSettingsProps> = () => {
    const [status, setStatus] = React.useState('');
    return (
        <div className='opt-section'>
            <CloudSync />
            <div className='opt-section-row'>
                <Button
                    variant='outlined'
                    onClick={async () => {
                        setStatus('…');
                        const result = await sendSyncSettingsToOtherBrowsers();
                        setStatus(getMessage(result && 'saved' in result && result.saved ? 'xbSyncDone' : 'xbSyncFailed'));
                    }}
                >
                    {getMessage('optionsSyncSettingsToOtherBrowsers')}
                </Button>
                <BetaIcon /> <span role="status">{status}</span>
                <div className='item-description'>{getMessage('optionsSyncSettingsToOtherBrowsersDescription')}</div>
            </div>
            <div className='opt-section-row'>
                <FileSync />
                <div className='item-description'>{getMessage('optionsFileSyncDescription')}</div>
            </div>
        </div>
    );
};

export default SyncSettings;
