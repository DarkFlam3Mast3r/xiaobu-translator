import { getMessage } from '../../../public/i18n';
import { closePanel } from '../../../redux/slice/panelStatusSlice';
import { useAppDispatch } from '../../../public/react-use';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import CollectButton from '../../../components/PanelIconButtons/CollectButton';
import DisplayEditAreaButton from '../../../components/PanelIconButtons/DisplayEditAreaButton';
import { useAppSelector, useOptions, useWindowSize } from '../../../public/react-use';
import { calculatePosition, drag } from '../../../public/utils';
import { GetStorageKeys, Position } from '../../../types';
import MultipleTranslateResult from '../MultipleTranslateResult';
import './style.css';
import PinButton from '../../../components/PanelIconButtons/PinButton';
import CloseButton from '../../../components/PanelIconButtons/CloseButton';
import Logo from '../../../components/Logo';
import scOptions from '../../../public/sc-options';

const useOptionsDependency: GetStorageKeys<
    'rememberPositionOfPinnedPanel' |
    'positionOfPinnedPanel' |
    'translatePanelMaxHeight' |
    'translatePanelWidth'
> = [
    'rememberPositionOfPinnedPanel',
    'positionOfPinnedPanel',
    'translatePanelMaxHeight',
    'translatePanelWidth'
];

const ResultBox: React.FC = () => {
    const [panelPosition, setPanelPosition] = useState<Position>({ x: 5, y: 5 });
    const [maxHeightGap, setMaxHeightGap] = useState(600);

    const mtEle = useRef<HTMLDivElement>(null);
    const oldPositionRef = useRef<Position>(undefined);
    const lastStablePanelPositionRef = useRef<Position>({ x: 5, y: 5 });

    const { show, position, pinning, displayEditArea } = useAppSelector(state => state.panelStatus);

    const {
        rememberPositionOfPinnedPanel,
        positionOfPinnedPanel,
        translatePanelMaxHeight,
        translatePanelWidth,
    } = useOptions(useOptionsDependency);

    const windowSize = useWindowSize();
    const dispatch = useAppDispatch();
    const moved = useRef(false);
    useEffect(()=>{
        if (!show) {return;}
        const close = (e:KeyboardEvent)=>{
            if(e.key==='Escape' && !e.isComposing){dispatch(closePanel());}
        };
        window.addEventListener('keydown',close,true);
        return ()=>window.removeEventListener('keydown',close,true);
    },[show,dispatch]);

    useEffect(() => {
        if (rememberPositionOfPinnedPanel && pinning && mtEle.current) {
            setPanelPosition(calculatePosition(mtEle.current, positionOfPinnedPanel));

            lastStablePanelPositionRef.current = { ...positionOfPinnedPanel };
        }
    }, [rememberPositionOfPinnedPanel, pinning, positionOfPinnedPanel]);

    useEffect(() => {
        mtEle.current && setPanelPosition(calculatePosition(mtEle.current, lastStablePanelPositionRef.current));
    }, [windowSize]);

    useLayoutEffect(() => {
        if (!mtEle.current) { return; }

        const maxHeight = translatePanelMaxHeight.percentage ? ~~(windowSize.height * translatePanelMaxHeight.percent / 100) : translatePanelMaxHeight.px;
        setMaxHeightGap(maxHeight - mtEle.current.offsetHeight);
    }, [windowSize.height, translatePanelMaxHeight, displayEditArea]);

    const handleMouseUpCallback = useCallback((pos: Position) => {
        if (!mtEle.current) { return; }

        moved.current=true;
        const nextPosition = calculatePosition(mtEle.current, pos);

        if (rememberPositionOfPinnedPanel && pinning && (panelPosition.x !== nextPosition.x || panelPosition.y !== nextPosition.y)) {
            scOptions.set({ positionOfPinnedPanel: nextPosition });
        }

        lastStablePanelPositionRef.current = nextPosition;
        setPanelPosition(nextPosition);
    }, [rememberPositionOfPinnedPanel, pinning, panelPosition]);

    useLayoutEffect(() => {
        if (oldPositionRef.current === position || !mtEle.current) { return; }

        if (!pinning) {
            const nextPanelPosition = calculatePosition(mtEle.current, position);

            setPanelPosition(nextPanelPosition);
            lastStablePanelPositionRef.current = nextPanelPosition;
        }

        moved.current = false;
        oldPositionRef.current = position;
    }, [position, pinning]);

    useLayoutEffect(()=>{
        const panel=mtEle.current;
        if(!panel || !show){return;}
        const viewport=window.visualViewport;
        const fit=()=>{
            const left=(viewport?.offsetLeft??0)+5, top=(viewport?.offsetTop??0)+5;
            const width=(viewport?.width??window.innerWidth)-10, height=(viewport?.height??window.innerHeight)-10;
            const limit=translatePanelMaxHeight.percentage ? height*translatePanelMaxHeight.percent/100 : translatePanelMaxHeight.px;
            panel.style.maxHeight=Math.min(height,Math.max(120,limit))+'px';
            panel.style.maxWidth=width+'px';
            const {height:h,width:w}=panel.getBoundingClientRect();
            const fixed=pinning || moved.current;
            const pos=fixed ? lastStablePanelPositionRef.current : position;
            const above=pos.y-h-28;
            const y=!fixed && pos.y+h>top+height && above>=top ? above : pos.y;
            const next={x:Math.max(left,Math.min(pos.x,left+width-w)),y:Math.max(top,Math.min(y,top+height-h))};
            setPanelPosition(prev=>prev.x===next.x&&prev.y===next.y?prev:next);
        };
        fit();
        const observer=new ResizeObserver(fit);
        observer.observe(panel);
        viewport?.addEventListener('resize',fit);
        viewport?.addEventListener('scroll',fit);
        return ()=>{observer.disconnect();viewport?.removeEventListener('resize',fit);viewport?.removeEventListener('scroll',fit);};
    },[show,position,pinning,windowSize,translatePanelMaxHeight]);

    return (
        <div
            ref={mtEle}
            className='panel'
            style={{
                display: show ? 'flex' : 'none',
                left: `${panelPosition.x}px`,
                top: `${panelPosition.y}px`,
                width: translatePanelWidth.percentage ? `calc(${translatePanelWidth.percent}% - 10px)` : `${translatePanelWidth.px}px`
            }}
            onMouseUp={e => e.stopPropagation()}
            onMouseDown={e => e.stopPropagation()}
        >
            <div
                className='panel__header flex-justify-content-space-between'
                onMouseDown={e => { if(!(e.target as Element).closest('button')){drag(e.nativeEvent, panelPosition, setPanelPosition, handleMouseUpCallback);} }}
            >
                <span className='panel__header-logo flex-align-items-center'>
                    <Logo style={{pointerEvents: 'none'}} />{getMessage('brandName')}
                </span>
                <span className='panel__header-icons flex-align-items-center'>
                    <DisplayEditAreaButton />
                    <PinButton />
                    <CloseButton />
                </span>
            </div>
            <div className='panel__content'>
                <CollectButton expanded />
                <MultipleTranslateResult
                    maxHeightGap={maxHeightGap}
                />
            </div>
        </div>
    );
};

export default ResultBox;
