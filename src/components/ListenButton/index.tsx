import React, { useEffect, useRef, useState } from 'react';
import { getMessage } from '../../public/i18n';
import { playAudio } from '../../public/play-audio';
import IconFont from '../IconFont';

type ListenButtonProps = {
    text: string;
    source?: string;
    from?: string;
    ipa?: string;
    local?: boolean;
    className?: string;
};

const ListenButton: React.FC<ListenButtonProps> = ({ text, source, from, ipa, local, className }) => {
    const [playing, setPlaying] = useState(false);
    const [failed, setFailed] = useState(false);
    const stop = useRef<(() => void) | undefined>(undefined);

    useEffect(() => {
        setFailed(false);
        return () => stop.current?.();
    }, [text, source, from, ipa, local]);

    const onClick: React.MouseEventHandler<HTMLButtonElement> = e => {
        e.stopPropagation();
        if (stop.current) { stop.current(); return; }
        setFailed(false);
        setPlaying(true);
        stop.current = playAudio({ text, source, from, ipa, local }, () => {
            stop.current = undefined;
            setPlaying(false);
        }, () => setFailed(true));
    };
    const title = getMessage(failed ? 'lookupSpeechError' : playing ? 'lookupStopSpeech' : 'lookupSpeak');
    return (
        <button type="button" className={className} onClick={onClick} title={ipa ? title + ' ' + ipa : title}
            aria-label={title + ' ' + text + (ipa ? ' ' + ipa : '')}
            aria-pressed={playing} data-error={failed || undefined}
            style={{display:'inline-flex',alignItems:'center',justifyContent:'center',verticalAlign:'middle',
                padding:0,margin:0,border:0,background:'transparent',color:failed?'#b64b39':playing?'#3188ac':'inherit',
                font:'inherit',cursor:'pointer',width:'1.35em',height:'1.35em',flexShrink:0}}>
            <IconFont iconName={playing ? '#icon-stop' : '#icon-GoUnmute'} className="iconbutton button" />
        </button>
    );
};

export default ListenButton;
