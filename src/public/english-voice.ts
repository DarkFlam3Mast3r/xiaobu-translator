// Convert a single US dictionary reading to the subset of eSpeak IPA used by
// Kitten TTS. Keep the original display intact. Never tokenize arbitrary text.
import { toPhonemes } from './pronunciations';

const codes: Record<string, number> = {
    ' ':16, '.':4, 'ˈ':156, 'ˌ':157, 'ː':158,
    'ɑ':69, 'æ':72, 'ɔ':76, 'ð':81, 'ə':83, 'ɚ':85, 'ɛ':86, 'ɜ':87, 'ɡ':92,
    'ɪ':102, 'ŋ':112, 'θ':119, 'ɹ':123, 'ʃ':131, 'ʊ':135, 'ʌ':138, 'ʒ':147
};
const vowel = /[aeiouɑæɔəɛɜɝɚɪʊʌ]/;

export function wordTokens(ipa: string): number[] | undefined {
    if (!toPhonemes(ipa) || ipa.length > 64) { return; }
    const input = ipa.trim().replace(/^\/(.*)\/$|^\[(.*)\]$/, '$1$2').replace(/[.‿]/g, '')
        .replaceAll('ɫ','l').replaceAll('r','ɹ').replaceAll('g','ɡ').replaceAll('ɒ','ɑ').replaceAll('əʊ','oʊ');
    // CMU marks the beginning of a stressed syllable. The model expects the
    // stress directly before its vowel and distinguishes stressed STRUT from schwa.
    let phones = '';
    let stress = '';
    for (let i=0; i<input.length; i++) {
        const c=input[i];
        if (c==='ˈ'||c==='ˌ') { stress=c;continue; }
        if (!vowel.test(c)) { phones+=c;continue; }
        phones+=stress;
        if (c==='ɝ') { phones+=stress?'ɜː':'ɚ'; }
        else if (c==='ə' && stress) { phones+='ʌ'; }
        else if (c==='e' && input[i+1]!=='ɪ') { phones+='ɛ'; }
        else if (c==='i' || c==='u' || c==='ɑ' || c==='ɜ' || (c==='ɔ' && input[i+1]!=='ɪ')) {
            phones+=c;
            if (input[i+1]!=='ː' && (c!=='i'||stress)) { phones+='ː'; }
        } else { phones+=c; }
        stress='';
    }
    if (stress || !vowel.test(phones) || phones.length>56) { return; }
    // Give the initial velar stop a leading boundary. Otherwise the burst in
    // short words such as "gauge" can sound like a /d/.
    const ids=[0];
    if (phones.startsWith('ɡ')) { ids.push(codes[' ']); }
    for (const c of phones) {
        const code = /[a-z]/.test(c) ? c.charCodeAt(0)-54 : codes[c];
        if (!code) { return; }
        ids.push(code);
    }
    return [...ids, codes[' '], codes['.'], 0];
}
