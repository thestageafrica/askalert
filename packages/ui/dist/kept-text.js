'use client';
import { useCallback, useSyncExternalStore } from 'react';
// Search boxes can hold names and other people's details, so their text is kept in memory only: never in
// the address bar, browser storage or a log. It lasts while the app is open, across page changes and Back.
const texts = new Map();
const listeners = new Set();
const subscribe = (listener) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};
export const readKeptText = (key) => texts.get(key) ?? '';
export function keepText(key, value) {
    if (value)
        texts.set(key, value);
    else
        texts.delete(key);
    listeners.forEach((listener) => listener());
}
export function useKeptText(key) {
    const value = useSyncExternalStore(subscribe, () => readKeptText(key), () => '');
    const set = useCallback((next) => keepText(key, next), [key]);
    return [value, set];
}
//# sourceMappingURL=kept-text.js.map