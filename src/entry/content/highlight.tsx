import scOptions from '../../public/sc-options';
import { sendGetAllCollectedText, sendGetCollectedByText } from '../../public/send';
import { getIsEnabled } from '../../public/utils';

let collectedTextMap = new Map<string,string>();
let byNode = new WeakMap<Text,Range[]>();
const queue = new Set<Text>();
let phrases = new Map<string,string[]>();
let marks: Highlight | undefined;
let scheduled = false;
let enabled = false;
const ignore = 'canvas,br,hr,svg,img,script,link,style,input,textarea,select,[contenteditable],#xiaobu-translator-shadow';
const options = {characterData:true,childList:true,subtree:true};

const scanText = (node:Text) => {
    if (!marks) {return;}
    byNode.get(node)?.forEach(r=>marks?.delete(r));
    byNode.delete(node);
    if (!node.isConnected || !node.parentElement || node.parentElement.closest(ignore)) {return;}
    const value=node.data;
    const ranges:Range[]=[];
    const add = (index:number,length:number) => {
        if(index+length>node.length){return;}
        const r=new Range();
        r.setStart(node,index);r.setEnd(node,index+length);
        ranges.push(r);marks!.add(r);
    };
    for(const match of value.matchAll(/[a-zA-Z]+(?:['’-][a-zA-Z]+)*/g)) {
        const text=match[0].toLowerCase();
        if(collectedTextMap.has(text)){add(match.index!,text.length);}
    }
    if(phrases.size){
        const lower=value.toLowerCase();
        for(let index=0;index<lower.length;index++){
            const terms=phrases.get(lower[index]);
            if(!terms){continue;}
            for(const term of terms) { if(lower.startsWith(term,index)){add(index,term.length);break;} }
        }
    }
    if(ranges.length){byNode.set(node,ranges);}
};

const drain=()=>{
    scheduled=false;
    const start=performance.now();
    for(const node of queue){
        queue.delete(node);
        scanText(node);
        if(performance.now()-start>=6){break;}
    }
    if(queue.size){schedule();}
};
const schedule=()=>{
    if(scheduled || !queue.size){return;}
    scheduled=true;
    requestIdleCallback(drain,{timeout:100});
};
const collect=(node:Node)=>{
    if(node.nodeType===Node.TEXT_NODE){queue.add(node as Text);return;}
    if(node instanceof Element && node.matches(ignore)){return;}
    if(node instanceof Element && node.shadowRoot){
        collect(node.shadowRoot);
        observer.observe(node.shadowRoot,options);
    }
    for(let child=node.firstChild;child;child=child.nextSibling){collect(child);}
};
const observer=new MutationObserver(records=>{
    let removed=false;
    for(const record of records) {
        if(record.type==='characterData'){queue.add(record.target as Text);}
        record.addedNodes.forEach(collect);
        if(record.removedNodes.length){removed=true;}
    }
    if(removed && marks){marks.forEach(r=>{if(r.collapsed || !r.startContainer.isConnected){marks?.delete(r);}});}
    schedule();
});

export const initHighlight=()=>{
    if(!('Highlight' in self) || !CSS.highlights){return;}
    let generation=0;
    let style:HTMLStyleElement|undefined;
    const refresh=async()=>{
        const seq=++generation;
        const p=await scOptions.get(['translateBlackListMode','translateHostList','highlightCollectedText','hoverHighlighted']);
        if(seq!==generation){return;}
        enabled=p.highlightCollectedText && getIsEnabled(location.host,p.translateHostList,p.translateBlackListMode);
        window.removeEventListener('mousemove',onMouseMove);
        observer.disconnect();queue.clear();byNode=new WeakMap();
        CSS.highlights.delete('sc-highlight-text');
        marks=undefined;collectedTextMap.clear();phrases.clear();
        if(panel.isConnected){clearAllTimeout();panel.remove();panel.style.display='none';currentRange=null;}
        if(!enabled){style?.remove();return;}
        const words=await sendGetAllCollectedText();
        if(seq!==generation || 'code' in words || !words.length){return;}
        for(const raw of words){
            const term=raw.trim().toLowerCase();
            if(!term || collectedTextMap.has(term)){continue;}
            collectedTextMap.set(term,raw);
            if(!/^[a-z]+(?:['’-][a-z]+)*$/.test(term)){
                const list=phrases.get(term[0])??[];
                list.push(term);phrases.set(term[0],list);
            }
        }
        marks=new Highlight();
        CSS.highlights.set('sc-highlight-text',marks);
        style=style??document.createElement('style');
        style.textContent='::highlight(sc-highlight-text){background-color:#f9df9a;color:#213e50;}';
        document.head.appendChild(style);
        observer.observe(document.body,options);
        collect(document.body);schedule();
        if(p.hoverHighlighted){window.addEventListener('mousemove',onMouseMove);}
    };
    void refresh();
    chrome.storage.onChanged.addListener((changes,area)=>{
        if(area==='local' && (changes.highlightCollectedText || changes.hoverHighlighted || changes.translateHostList ||
            changes.translateBlackListMode || (enabled&&changes['xb:word-list']))){void refresh();}
    });
};

const throttle = (fn: (...args: any[]) => void, delay: number) => {
    let timeout: number | null = null;
    return (...args: any[]) => {
        if (timeout) { return; }
        fn(...args);
        timeout = setTimeout(() => {
            timeout = null;
        }, delay);
    };
};

let currentRange: Range | null = null;
let showPanelTimeout: number | null = null;
let hidePanelTimeout: number | null = null;
const panel = document.createElement('div');
panel.style.position = 'fixed';
panel.style.width = '400px';
panel.style.height = '200px';
panel.style.maxWidth = 'calc(100vw - 40px)';
panel.style.maxHeight = 'calc(100vh - 30px)';
panel.style.backgroundColor = '#ffffff';
panel.style.display = 'none';
panel.style.padding = '10px 14px';
panel.style.fontSize = '14px';
panel.style.boxShadow = 'rgb(0 0 0 / 20%) 0px 0px 15px';
panel.style.zIndex = '2147483647';
panel.style.whiteSpace = 'pre-wrap';
panel.style.overflowY = 'auto';
panel.style.borderRadius = '4px';
panel.style.color = '#000000';


const clearAllTimeout = () => {
    showPanelTimeout && clearTimeout(showPanelTimeout);
    hidePanelTimeout && clearTimeout(hidePanelTimeout);
    showPanelTimeout = null;
    hidePanelTimeout = null;
};

const onPanelMouseMove = (e: MouseEvent) => {
    clearAllTimeout();
    e.stopPropagation();
};

const showPanel = (x: number, y: number, text: string) => {
    clearAllTimeout();

    showPanelTimeout = setTimeout(() => {
        panel.style.left = `${x}px`;
        panel.style.top = `${y}px`;
        if(!panel.isConnected){document.documentElement.append(panel);}
        panel.style.display = 'block';
        panel.addEventListener('mousemove', onPanelMouseMove);

        text = collectedTextMap.get(text.toLowerCase()) ?? '';

        sendGetCollectedByText(text).then((res) => {
            if ('code' in res) {
                panel.innerText = `(${res.code})`;
                return;
            }

            let result = '';
            res.translations.forEach(({ translateRequest }) => {
                if (translateRequest.status !== 'finished') { return; }

                result += translateRequest.result.result.join('\n');

                if (translateRequest.result.dict) {
                    result += '\n\n' + translateRequest.result.dict.join('\n');
                }
            });

            if (!result) {
                result = '(Empty)';
            }

            panel.innerText = result;
        });
    }, 1000);
};

const hidePanel = () => {
    currentRange = null;

    if (hidePanelTimeout) {return; }

    clearAllTimeout();

    hidePanelTimeout = setTimeout(() => {
        panel.style.display = 'none';
        panel.removeEventListener('mousemove', onPanelMouseMove);
    }, 500);
};

const onMouseMove = throttle((e: MouseEvent) => {
    const { clientX, clientY } = e;

    const hit = document.caretRangeFromPoint(clientX,clientY);
    const ranges = hit ? byNode.get(hit.startContainer as Text) ?? [] : [];
    const range = ranges.find((range) => {
        return [...range.getClientRects()].find(({ left, right, top, bottom }) => {
            return left <= clientX && clientX <= right && top <= clientY && clientY <= bottom;
        });
    });

    if (currentRange === range) {
         return;
    }
    else if (range) {
        clearAllTimeout();

        currentRange = range;
        const left = Math.max(5, Math.min(window.innerWidth - 40 - 400, clientX + 10));
        const top = Math.max(5, Math.min(window.innerHeight - 30 - 200, clientY + 10));
        showPanel(left, top, range.toString());
    }
    else if (currentRange) {
        hidePanel();
    }
    else if (!range && panel.style.display !== 'none') {
        hidePanel();
    }
}, 50);
