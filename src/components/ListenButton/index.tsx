import { getMessage } from '../../public/i18n';
import React, { useCallback, useState } from 'react';
import { pauseAudio, playAudio } from '../../public/play-audio';
import IconFont from '../IconFont';

type ListenButtonProps = {
    text: string;
    source: string;
    from: string;
};

const ListenButton: React.FC<ListenButtonProps> = ({ text, source, from }) => {
    const [playing, setPlaying] = useState(false);
    const [failed, setFailed] = useState(false);

    const onAudioPaused = useCallback(() => {
        setPlaying(false);
    }, []);

    const onListenButtonClick: React.MouseEventHandler<HTMLButtonElement> = useCallback((e) => {
        e.stopPropagation();

        if (playing) {
            pauseAudio();
        }
        else {
            setFailed(false);
            setPlaying(true);
            playAudio({ text, source, from }, onAudioPaused, () => setFailed(true));
        }
    }, [text, source, from, playing, onAudioPaused]);

    return (
        <><button type="button" onClick={onListenButtonClick} title={getMessage(playing ? 'lookupStopSpeech':'lookupSpeak')}
            aria-label={getMessage(playing ? 'lookupStopSpeech':'lookupSpeak')+' '+text}
            style={{padding:0,border:0,background:'transparent',color:'inherit',font:'inherit',cursor:'pointer'}}>
            <IconFont iconName={playing ? '#icon-stop' : '#icon-GoUnmute'} className="iconbutton button" />
        </button>
        {failed && <span role="alert" style={{fontSize:'12px',lineHeight:1.6,whiteSpace:'normal'}}>{getMessage('lookupSpeechError')}</span>}</>
    );
};

export default ListenButton;
