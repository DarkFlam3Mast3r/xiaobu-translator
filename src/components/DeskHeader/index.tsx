import React from 'react';
import { getMessage } from '../../public/i18n';
import './style.css';

const DeskHeader: React.FC<{ current: 'history' | 'collection'; }> = ({ current }) => (
    <header className='xiaobu-desk-header'>
        <div className='xiaobu-desk-brand'>
            <img src='/image/icon-128.png' width='48' height='48' alt='' />
            <span>{getMessage('brandName')}</span>
        </div>
        <nav className='xiaobu-desk-tabs' aria-label={getMessage('brandName')}>
            <a href='history.html' aria-current={current === 'history' ? 'page' : undefined}>{getMessage('lookupTitle')}</a>
            <a href='collection.html' aria-current={current === 'collection' ? 'page' : undefined}>{getMessage('collectionTitle')}</a>
        </nav>
    </header>
);

export default DeskHeader;
