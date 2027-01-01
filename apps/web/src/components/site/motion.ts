'use client';

/** Small browser facts the public site adjusts to: reduced motion, data saver, and the first time an element is seen. */
import { useEffect, useRef, useState, type RefObject } from 'react';

function useMedia(query: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(query);
    const sync = () => setOn(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [query]);
  return on;
}

export const useReducedMotion = () => useMedia('(prefers-reduced-motion: reduce)');

/** True when the visitor asked the browser to save data, or the connection is 2G. */
export function useSaveData(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    setOn(Boolean(connection?.saveData) || /(^|-)2g$/.test(connection?.effectiveType ?? ''));
  }, []);
  return on;
}

/** Becomes true once, the first time the element is at least `share` in view. */
export function useSeenOnce<T extends Element>(share = 0.25): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return undefined;
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setSeen(true);
        io.disconnect();
      }
    }, { threshold: share });
    io.observe(el);
    return () => io.disconnect();
  }, [seen, share]);
  return [ref, seen];
}
