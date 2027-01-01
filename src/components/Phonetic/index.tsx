import React, { useEffect, useState } from 'react';
import { lookupPronunciation } from '../../public/lookup-pronunciation';
import { splitPronunciations, toPhonemes } from '../../public/pronunciations';
import { getMessage } from '../../public/i18n';
import ListenButton from '../ListenButton';

type PhoneticProps = {
    text: string;
    from?: string;
    provided?: string;
    source?: string;
    local?: boolean;
};

// The content script receives the dictionary value from the worker. Extension pages can
// read the same bundled dictionary directly, including for older saved lookups.
export const Pronunciations = ({ text, from, source, local, provided, dictionary }: PhoneticProps & {dictionary?: string}) => {
    const supplied = splitPronunciations(provided);
    const fallback = splitPronunciations(dictionary);
    const useDictionary = fallback.length > supplied.length ||
        (fallback.length > 1 && supplied.some(ipa => !toPhonemes(ipa)));
    const variants = useDictionary ? fallback : supplied;
    if (!variants.length) {
        return <ListenButton className="lookup-speech" text={text} source={source} from={from} local={local}/>;
    }

    const multiple = variants.length > 1 && /^en(?:[-_]|$)/i.test(from ?? '');
    return <span className="lookup-phonetic" dir="auto"
        title={getMessage(variants === supplied ? 'lookupProvidedPhonetic' : 'lookupUsPhonetic')}>
        {variants.map((ipa, index) => <span key={ipa} className="lookup-reading"
            style={{display:'inline-flex', alignItems:'center', maxWidth:'100%', gap:2, marginInlineEnd:index < variants.length-1 ? 9 : 0}}>
            <span style={{overflowWrap:'anywhere',minWidth:0}}>{ipa}</span>
            <ListenButton className="lookup-speech" text={text} source={source} from={from}
                ipa={multiple ? ipa : undefined} reading={!multiple && toPhonemes(ipa) ? ipa : undefined} local={local}/>
        </span>)}
    </span>;
};

export const Phonetic = (props: PhoneticProps) => {
    const { text, from } = props;
    const [dictionary, setDictionary] = useState<string>();
    useEffect(() => {
        let live = true;
        setDictionary(undefined);
        void lookupPronunciation(text, from ?? '').then(value => {
            if (live) { setDictionary(value); }
        }).catch(() => undefined);
        return () => { live = false; };
    }, [text, from]);
    return <Pronunciations {...props} dictionary={dictionary} />;
};
