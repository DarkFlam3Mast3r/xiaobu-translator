import { useEffect, useState } from 'react';
import { activityFor, dayTime, type Activity } from '../../public/vocabulary';

export function useActivity() {
    const [counts, setCounts] = useState(new Map<string, Activity>());
    const [ready,setReady] = useState(false);
    useEffect(() => {
        let live = true;
        let last = dayTime(Date.now());
        // Serializing delta reads ensures an earlier snapshot cannot replace a later edit.
        let work = Promise.resolve();
        const refresh = (text?: string) => {
            work = work.then(async () => {
                if (!live) { return; }
                const data = await activityFor(text ? [text] : undefined);
                if (!live) { return; }
                if (!text) { setCounts(data); }
                else {
                    setCounts(old => {
                        const next = new Map(old);
                        const value = data.get(text);
                        if (value) { next.set(text,value); } else { next.delete(text); }
                        return next;
                    });
                }
                setReady(true);
            }).catch(()=>setReady(false));
        };
        const channel = new BroadcastChannel('xb-activity');
        channel.onmessage = event => refresh(event.data);
        refresh();
        const rollover = () => {
            const day = dayTime(Date.now());
            if (day !== last) { last=day; refresh(); }
        };
        window.addEventListener('focus',rollover);
        const timer = window.setInterval(rollover,60000);
        return () => { live=false; channel.close(); window.removeEventListener('focus',rollover); clearInterval(timer); };
    },[]);
    return { counts, ready };
}
