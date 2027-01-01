import { useSyncExternalStore } from 'react';

/** Looks every `ms` while the tab is in view, and at once when the person comes back to it. Nothing is asked of the server while it is hidden. Returns how to stop. */
export function whileVisible(look: () => void, ms: number): () => void {
  const go = () => { if (document.visibilityState === 'visible') look(); };
  const timer = window.setInterval(go, ms);
  document.addEventListener('visibilitychange', go);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', go);
  };
}

const USUAL_SECONDS = 45;
let seconds = USUAL_SECONDS;
const readers = new Set<() => void>();

/** The setting "Admin looks for new notices every", as the last answer of the bell gave it. */
export function setPollSeconds(value: unknown): void {
  const next = typeof value === 'number' && Number.isInteger(value) && value >= 30 && value <= 600 ? value : USUAL_SECONDS;
  if (next === seconds) return;
  seconds = next;
  readers.forEach((tell) => tell());
}
export const pollSeconds = (): number => seconds;
export function usePollSeconds(): number {
  return useSyncExternalStore((tell) => { readers.add(tell); return () => readers.delete(tell); }, pollSeconds, () => USUAL_SECONDS);
}
