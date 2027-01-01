import React, { useEffect, useRef, useState } from 'react';
import { getMessage } from '../../public/i18n';
import { playAudio } from '../../public/play-audio';
import IconFont from '../IconFont';

type ListenButtonProps = {
    text: string;
    source?: string;
    from?: string;
    ipa?: string;
    reading?: string;
    local?: boolean;
    className?: string;
};

const ListenButton: React.FC<ListenButtonProps> = ({ text, source, from, ipa, reading, local, className }) => {
    const [playing, setPlaying] = useState(false);
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    const stop = useRef<(() => void) | undefined>(undefined);

    useEffect(() => {
        setFailed(false);
        return () => stop.current?.();
    }, [text, source, from, ipa, reading, local]);

    const onClick: React.MouseEventHandler<HTMLButtonElement> = e => {
        e.stopPropagation();
        if (stop.current) { stop.current(); return; }
        setFailed(false);
        setPlaying(true);
        setLoading(true);
        stop.current = playAudio({ text, source, from, ipa, reading, local }, () => {
            stop.current = undefined;
            setPlaying(false);
            setLoading(false);
        }, () => setFailed(true), () => setLoading(false));
    };
    const title = getMessage(failed ? 'lookupSpeechError' : loading ? 'xbPreparingVoice' : playing ? 'lookupStopSpeech' : 'lookupSpeak');
    return (
        <button type="button" className={className} onClick={onClick} title={ipa ? title + ' ' + ipa : title}
            aria-label={title + ' ' + text + (ipa ? ' ' + ipa : '')}
            aria-pressed={playing} aria-busy={loading} data-error={failed || undefined}
            style={{display:'inline-flex',alignItems:'center',justifyContent:'center',verticalAlign:'middle',
                padding:0,margin:0,border:0,background:'transparent',color:failed?'#b64b39':playing?'#3188ac':'inherit',
                font:'inherit',cursor:'pointer',width:'1.35em',height:'1.35em',flexShrink:0}}>
            {loading ? <svg viewBox="0 0 20 20" width="1em" height="1em" aria-hidden="true">
                <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="2" strokeDasharray="34 18" fill="none">
                    <animateTransform attributeName="transform" type="rotate" from="0 10 10" to="360 10 10" dur="0.9s" repeatCount="indefinite"/>
                </circle>
                <rect x="7" y="7" width="6" height="6" rx="1" fill="currentColor"/>
            </svg> : <IconFont iconName={playing ? '#icon-stop' : '#icon-GoUnmute'} className="iconbutton button" />}
        </button>
    );
};

export default ListenButton;
