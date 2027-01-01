import type { DefaultOptions } from '../types';

// Never derive the transfer list from storage keys. New settings are private by default.
export const transferable = [
    'userLanguage', 'translateDirectly', 'translateWithKeyPress', 'defaultAudioSource',
    'preferredLanguage', 'secondPreferredLanguage', 'audioVolume', 'audioPlaybackRate', 'englishWordVoice',
    'translatePanelWidth', 'translatePanelMaxHeight', 'translatePanelFontSize', 'styleVarsList',
    'styleVarsIndex', 'btnPosition', 'hideButtonAfterFixedTime', 'hideButtonFixedTime',
    'pinThePanelWhileOpeningIt', 'translateDirectlyWhilePinning', 'doNotRespondInTextBox',
    'autoTranslateAfterInput', 'translateButtons', 'displayOfTranslation', 'displayModeEnhancement',
    'webPageTranslateTo', 'webPageTranslateDisplayMode', 'noControlBarWhileFirstActivating',
    'comparisonCustomization', 'translateDynamicContent', 'highlightCollectedText', 'hoverHighlighted',
    'customizeStyleText', 'translateButtonsTL', 'autoPlayAudio', 'autoPlayAudioLangs',
    'multipleTranslateFrom', 'multipleTranslateTo', 'rememberHistoryPanelStatus', 'contextMenus'
] as const satisfies readonly (keyof DefaultOptions)[];

export const portableSettings = (source: Record<string, unknown>) => Object.fromEntries(
    transferable.filter(key => Object.hasOwn(source, key)).map(key => [key, source[key]])
);
