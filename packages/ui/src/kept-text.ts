'use client';

import { useCallback, useSyncExternalStore } from 'react';

// Search boxes can hold names and other people's details, so their text is kept in memory only: never in
// the address bar, browser storage or a log. It lasts while the app is open, across page changes and Back.
const texts = new Map<string, string>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const readKeptText = (key: string): string => texts.get(key) ?? '';

export function keepText(key: string, value: string): void {
  if (value) texts.set(key, value);
  else texts.delete(key);
  listeners.forEach((listener) => listener());
}

export function useKeptText(key: string): [string, (value: string) => void] {
  const value = useSyncExternalStore(subscribe, () => readKeptText(key), () => '');
  const set = useCallback((next: string) => keepText(key, next), [key]);
  return [value, set];
}
