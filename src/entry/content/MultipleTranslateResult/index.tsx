import React from 'react';
import MtResult from '../../../components/MtResult';
import MtAddSource from '../../../components/MtAddSource';
import LanguageSelection from '../../../components/LanguageSelection';
import RawText from '../../../components/RawText';
import { mtLangCode } from '../../../constants/langCode';
import './style.css';
import { getMessage } from '../../../public/i18n';
import { useAppSelector, useIsHistoryEnabled, useTranslation } from '../../../public/react-use';

const MultipleTranslateResult: React.FC = React.memo(() => {
    const { displayEditArea } = useAppSelector(state => state.panelStatus);

    const historyEnabled = useIsHistoryEnabled(window.location.host);

    const {
        state: { translations, text, from, to },
        actions: { setText, setLanguage, retry, addSource, removeSource },
        insertToggle
    } = useTranslation({ recordTranslation: historyEnabled, insertTranslation: true });

    const sequence = useAppSelector(state => state.translation.lookupSequence);
    return (
        <>
            {displayEditArea && <div>
                <RawText
                    defaultValue={text}
                    rawTextTranslate={setText}
                />
                <LanguageSelection
                    onChange={setLanguage}
                    from={from}
                    to={to}
                    languageCodes={mtLangCode}
                />
            </div>}
            <div className='multiple-result'>
                {translations.length === 0 ? (
                    <>
                        <div className='multiple-result__add-source'>{getMessage('sentenceAddTranslateSource')}</div>
                        <MtAddSource translations={translations} addSource={addSource} />
                    </>
                ) : (
                    translations.map(({ source, translateRequest }) => (
                        <MtResult
                            hidePhonetic
                            source={source}
                            translateRequest={translateRequest}
                            key={sequence + ':' + source}
                            remove={() => removeSource(source)}
                            retry={() => retry(source)}
                            setText={setText}
                            insertResult={insertToggle && (translation => insertToggle(source, translation))}
                        />
                    ))
                )}
            </div>
        </>
    );
});

export default MultipleTranslateResult;
