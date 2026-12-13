// Keep stress marks intact. Only the delimiters around one transcription are optional.
const bare = (value: string) => value.replace(/^(?:\/(.*)\/|\[(.*)\])$/, '$1$2').trim();

export const splitPronunciations = (value = '') => {
    const seen = new Set<string>();
    return value.split(/[,，;；、|\n]+|(?<=[/\]])\s+(?=[/[])/).map(part => part.trim()).filter(part => {
        const key = bare(part).normalize('NFC');
        if (!key || seen.has(key)) { return false; }
        seen.add(key);
        return true;
    });
};

// English ipa-dict (CMU) to eSpeak en-us mnemonics. Match diphthongs first.
// Never forward arbitrary text, brackets, or control sequences to the synthesizer.
const symbols: Record<string, string> = {
    'ˈ': "'", 'ˌ': ',', 'eɪ': 'eI', 'aɪ': 'aI', 'aʊ': 'aU', 'oʊ': 'oU', 'ɔɪ': 'OI',
    'ɑ': 'A:', 'ɹ': 'r', 'ɪ': 'I', 'ə': '@', 'ɛ': 'E', 'æ': 'a', 'i': 'i:', 'ʊ': 'U',
    'u': 'u:', 'ɫ': 'l', 'ŋ': 'N', 'ʃ': 'S', 'ɝ': '3:', 'ɔ': 'O:', 'ɡ': 'g',
    'θ': 'T', 'ʒ': 'Z', 'ð': 'D', 'ʌ': 'V', 'ɚ': '@r', 'ɒ': '0', 'ɜ': '3:',
    'iː': 'i:', 'ɑː': 'A:', 'uː': 'u:', 'ɜː': '3:', 'ɔː': 'O:', 'əʊ': 'oU',
    'b':'b', 'd':'d', 'f':'f', 'g':'g', 'h':'h', 'j':'j', 'k':'k', 'l':'l', 'm':'m',
    'n':'n', 'p':'p', 'r':'r', 's':'s', 't':'t', 'v':'v', 'w':'w', 'z':'z', 'e':'E',
};

export const toPhonemes = (ipa: string): string | undefined => {
    if (typeof ipa !== 'string' || ipa.length > 128) { return; }
    const value = bare(ipa).replace(/[.‿]/g, '');
    let result = '';
    for (let i = 0; i < value.length; i++) {
        const pair = i + 1 < value.length && symbols[value.slice(i, i + 2)];
        if (pair) { result += pair; i++; continue; }
        const phoneme = symbols[value[i]];
        if (!phoneme) { return; }
        result += phoneme;
    }
    return /[a-zA-Z@03]/.test(result) ? result : undefined;
};
