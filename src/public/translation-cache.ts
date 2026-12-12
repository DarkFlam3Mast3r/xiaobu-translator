export const translationCacheKey = (text: string, source: string, from: string, to: string) =>
    JSON.stringify([text, source, from, to]);

export const createTranslationCache = <T,>(capacity: number) => {
    const entries = new Map<string, T>();

    return {
        get(key: string) {
            const value = entries.get(key);
            if (value !== undefined) {
                entries.delete(key);
                entries.set(key, value);
            }
            return value;
        },
        set(key: string, value: T) {
            entries.delete(key);
            entries.set(key, value);
            if (entries.size > capacity) {
                const oldest = entries.keys().next().value;
                if (oldest !== undefined) { entries.delete(oldest); }
            }
        }
    };
};
