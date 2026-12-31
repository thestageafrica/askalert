'use client';

import { useEffect, useRef } from 'react';

/** While a sheet is open, the phone's back button closes it instead of leaving the page. */
export function useBackCloses(open: boolean, close: () => void): void {
  const now = useRef(close);
  useEffect(() => {
    now.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const mark = `sheet-${Date.now()}`;
    const mine = () => (window.history.state as { sheet?: string } | null)?.sheet === mark;
    window.history.pushState({ ...(window.history.state as object | null), sheet: mark }, '');
    const back = () => {
      if (!mine()) now.current();
    };
    window.addEventListener('popstate', back);
    return () => {
      window.removeEventListener('popstate', back);
      // Closed another way: take our own step out of the history. A tap on a link has already moved on.
      if (mine()) window.history.back();
    };
  }, [open]);
}
