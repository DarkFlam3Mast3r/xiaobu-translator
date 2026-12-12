import React from 'react';
import { getMessage } from '../../../../public/i18n';

const More: React.FC = () => {
    return (
        <div className='opt-section'>
            <div className='opt-section-row'>
                <strong>{getMessage('brandName')} {chrome.runtime.getManifest().version}</strong>
                <div className='item-description'>{getMessage('optionsAboutBuild')}</div>
            </div>
            <div className='opt-section-row'>
                <a
                    target='_blank'
                    href='https://github.com/chunibyocola/sc-translator-crx'
                    rel='noopener noreferrer'
                >
                    {getMessage('optionsUpstreamSource')}
                </a>
            </div>
        </div>
    );
};

export default More;
