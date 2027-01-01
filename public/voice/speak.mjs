import * as ort from './ort.wasm.min.mjs';

ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.wasm.wasmPaths = new URL('./', import.meta.url).href;
const sampleRate = 24000;
let ready;

async function initialize() {
    const [session,styles] = await Promise.all([
        ort.InferenceSession.create(new URL('kitten_tts_nano_v0_8.onnx',import.meta.url).href,
            {executionProviders:['wasm'],enableCpuMemArena:false}),
        fetch(new URL('styles.bin',import.meta.url)).then(res=>res.arrayBuffer())
    ]);
    if (styles.byteLength !== 2048) { throw Error('Invalid speaker styles'); }
    return {session,styles};
}

// Trim the model's variable padding by signal level, leaving space for stops and
// trailing fricatives. A fixed-length cut can lose the final /t/ or /s/.
function encodeWave(samples) {
    let peak=0;
    for (const s of samples) { peak=Math.max(peak,Math.abs(s)); }
    if (!Number.isFinite(peak) || peak<0.001) { throw Error('Empty audio'); }
    const threshold=peak*0.008;
    let start=0, end=samples.length;
    while (start<end && Math.abs(samples[start])<threshold) { start++; }
    while (end>start && Math.abs(samples[end-1])<threshold) { end--; }
    start=Math.max(0,start-1080);
    end=Math.min(samples.length,end+2160);
    const n=end-start;
    if (n<2400 || n>sampleRate*6) { throw Error('Unexpected audio duration'); }
    const bytes=new Uint8Array(44+2*n);
    const view=new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode('RIFF    WAVEfmt '));
    view.setUint32(4,bytes.length-8,true);
    view.setUint32(16,16,true);
    view.setUint16(20,1,true);
    view.setUint16(22,1,true);
    view.setUint32(24,sampleRate,true);
    view.setUint32(28,sampleRate*2,true);
    view.setUint16(32,2,true);
    view.setUint16(34,16,true);
    bytes.set(new TextEncoder().encode('data'),36);
    view.setUint32(40,n*2,true);
    for (let i=0;i<n;i++) {
        const fade=Math.min(1,i/96,(n-1-i)/144);
        view.setInt16(44+i*2,Math.round(28500*fade*samples[start+i]/peak),true);
    }
    let binary='';
    for (let i=0;i<bytes.length;i+=8192) { binary+=String.fromCharCode(...bytes.subarray(i,i+8192)); }
    return 'data:audio/wav;base64,'+btoa(binary);
}

self.onmessage = async ({data:{ids,voice,speed}}) => {
    try {
        ready ??= initialize().catch(e=>{ready=undefined;throw e;});
        const {session,styles}=await ready;
        const input_ids = new ort.Tensor('int64',BigInt64Array.from(ids,BigInt),[1,ids.length]);
        const style = new ort.Tensor('float32',new Float32Array(styles,voice==='jasper'?1024:0,256),[1,256]);
        const tempo = new ort.Tensor('float32',new Float32Array([0.81*speed]),[1]);
        const {waveform}=await session.run({input_ids,style,speed:tempo},['waveform']);
        try { self.postMessage({dataUri:encodeWave(waveform.data)}); }
        finally { waveform.dispose(); }
    } catch {
        self.postMessage(null);
    }
};
