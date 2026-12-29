'use client';

import { useEffect, useRef } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { webBrowserClient } from '../supabase-browser';
import { playNoticeSound, readySoundOnFirstTap } from './sound';

const CHECK_MS = 20_000;

/** Reads the notices again as soon as the server adds one, and every 20 seconds while the app is in view in case the live line drops. */
export function useLiveNotices(side: 'buyer' | 'vendor', userId: string | undefined, refresh: () => Promise<void>): void {
  useEffect(() => {
    const client = webBrowserClient() as unknown as SupabaseClient | null;
    if (!client || !userId) return;
    const look = () => { if (document.visibilityState === 'visible') void refresh(); };
    const channel = client
      .channel(`notices:${side}:${userId}`)
      // Read even when hidden, so the sound plays.
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, () => void refresh())
      .subscribe();
    const timer = window.setInterval(look, CHECK_MS);
    document.addEventListener('visibilitychange', look);
    window.addEventListener('online', look);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('online', look);
      void client.removeChannel(channel);
    };
  }, [side, userId, refresh]);
}

type Seen = { id: string; readAt?: string };
/** The first unread notice that was not there before, or null. The first list a person gets is never "new". */
export function firstNew(before: ReadonlySet<string> | null, items: readonly Seen[]): string | null {
  return before ? (items.find((item) => !item.readAt && !before.has(item.id))?.id ?? null) : null;
}

export function useNoticeSound(items: readonly Seen[], loaded: boolean, userId: string | undefined): void {
  const seen = useRef<{ user: string; ids: Set<string> } | null>(null);
  useEffect(() => readySoundOnFirstTap(), []);
  useEffect(() => {
    if (!loaded || !userId) {
      seen.current = null;
      return;
    }
    const before = seen.current?.user === userId ? seen.current.ids : null;
    const fresh = firstNew(before, items);
    seen.current = { user: userId, ids: new Set([...(before ?? []), ...items.map((item) => item.id)]) };
    if (fresh) playNoticeSound(fresh);
  }, [items, loaded, userId]);
}
