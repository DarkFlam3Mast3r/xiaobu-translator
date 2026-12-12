import React, { useState, useEffect } from 'react';
import { getCurrentTabHost, openCollectionPage } from '../../public/utils';
import { getMessage } from '../../public/i18n';
import './style.css';
import CollectButton from '../PanelIconButtons/CollectButton';
import ToggleTranslateButton from '../PanelIconButtons/ToggleTranslateButton';
import ToggleHistoryButton from '../PanelIconButtons/ToggleHistoryButton';
import OpenOptionsPageButton from '../PanelIconButtons/OpenOptionsPageButton';
import SwitchThemeButton from '../PanelIconButtons/SwitchThemeButton';
import PageTranslationButton from '../PanelIconButtons/PageTranslationButton';
import Logo from '../Logo';

const PopupHeader: React.FC = () => {
    const [host, setHost] = useState('');

    useEffect(() => {
        getCurrentTabHost().then(tabHost => setHost(tabHost));
    }, []);

    return (
        <header>
            <div className='xiaobu-popup-brand'>
                <span><Logo />{getMessage('brandName')}</span>
                <nav aria-label={getMessage('brandName')}>
                    <a href='/history.html' target='_blank' rel='noopener noreferrer'>{getMessage('lookupTitle')}</a>
                    <button type='button' onClick={openCollectionPage}>{getMessage('collectionTitle')}</button>
                </nav>
            </div>
            <div className='popup-header flex-justify-content-space-between'>
                <div className='popup-header__left flex-align-items-center'><PageTranslationButton host={host} /></div>
                <div className='popup-header__icons flex-align-items-center'>
                    <CollectButton />
                    <SwitchThemeButton />
                    <ToggleTranslateButton host={host} />
                    <ToggleHistoryButton host={host} />
                    <OpenOptionsPageButton />
                </div>
            </div>
        </header>
    );
};

export default PopupHeader;
