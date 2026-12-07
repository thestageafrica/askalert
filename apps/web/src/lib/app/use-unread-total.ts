'use client';

import { useEffect, useState } from 'react';
import { hubUnreadTotal } from './conversation-remote';
import { webSupabaseEnabled } from '../supabase-browser';

/**
 * Returns the total unread count for one mode ('buyer' | 'vendor').
 * Re-fetches whenever the trigger value changes (pass a pathname or revision).
 */
export function useUnreadTotal(mode: 'buyer' | 'vendor', trigger?: unknown): number {
  const [total, setTotal] = useState(0);

  useEffect(() => {
    if (!webSupabaseEnabled()) return;
    let cancelled = false;
    void hubUnreadTotal(mode).then((n) => {
      if (!cancelled) setTotal(n);
    });
    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, trigger]);

  return total;
}
