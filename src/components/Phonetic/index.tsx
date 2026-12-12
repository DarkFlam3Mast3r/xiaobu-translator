import React, {useEffect, useState} from 'react';
import {lookupPronunciation} from '../../public/lookup-pronunciation';
import {getMessage} from '../../public/i18n';

export const Phonetic = ({text,from,provided}:{text:string; from?:string;provided?:string}) => {
    const [value,setValue] = useState<string>();
    useEffect(()=>{
        let live=true;
        setValue(undefined);
        if (!provided) {
            void lookupPronunciation(text,from ?? '').then(v=>{if(live){setValue(v);}}).catch(()=>undefined);
        }
        return ()=>{live=false;};
    },[text,from,provided]);
    return provided || value ? <span className="lookup-phonetic" dir="auto"
        title={getMessage(provided?'lookupProvidedPhonetic':'lookupUsPhonetic')}>{provided || value}</span>:null;
};
