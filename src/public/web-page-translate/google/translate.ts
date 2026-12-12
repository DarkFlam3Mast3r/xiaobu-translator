import type { WebpageTranslateFn } from '..';
import { GOOGLE_COM } from '../../../constants/translateSource';
import { sendTranslate } from '../../send';
import { RESULT_ERROR } from '../../translate/error-codes';

// Use the existing background translation route, including its on-device-only check.
// Keep whitespace and node boundaries locally so links and inline formatting stay in place.
export const translate: WebpageTranslateFn = async ({ paragraphs, targetLanguage }) => {
    const parts = paragraphs.map(nodes => nodes.map(text => text.split(/(\r\n?|\n)/)));
    const lines = parts.flat(2).map(line => line.trim()).filter(Boolean);
    if (!lines.length) { return paragraphs.map(translations => ({ translations })); }

    const response = await sendTranslate({
        source: GOOGLE_COM, text: lines.join('\n'), from: 'auto', to: targetLanguage
    }, 0);
    if ('code' in response) { throw Object.assign(new Error(response.code), { code: response.code }); }

    const { result, from } = response.translation;
    // Never attach a translated line to the wrong element if the provider merged/split lines.
    if (!Array.isArray(result) || result.length !== lines.length || result.some(line => typeof line !== 'string' || !line.trim())) {
        throw Object.assign(new Error(RESULT_ERROR), { code: RESULT_ERROR });
    }

    let index = 0;
    return parts.map(nodes => ({
        detectedLanguage: from,
        translations: nodes.map(pieces => pieces.map(piece => {
            const text = piece.trim();
            return text ? piece.replace(text, () => result[index++].trim()) : piece;
        }).join(''))
    }));
};
