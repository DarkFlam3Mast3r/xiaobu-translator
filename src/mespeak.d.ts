declare module 'mespeak' {
    const meSpeak: {
        loadConfig(config: object): void;
        loadVoice(voice: object): void;
        speak(text: string, options: {rawdata: 'data-url'; speed: number}): string | null;
    };
    export default meSpeak;
}
