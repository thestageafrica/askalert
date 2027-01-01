'use client';

import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { webBrowserClient, webSupabaseEnabled } from '../supabase-browser';
import { useNotificationsStore } from './notifications-store';

// The count that was last opened, for this visit only. A new reply makes the number larger, and the button asks for attention again.
const seen = { buyer: 0, vendor: 0 };

/** Support cases with something new. Read again when a notification arrives, when the tab is shown, and every minute. */
export function useSupportUnread(mode: 'buyer' | 'vendor'): { unread: number; fresh: boolean; opened: () => void } {
  const { unreadCount } = useNotificationsStore();
  const [unread, setUnread] = useState(0);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') setTick((n) => n + 1); };
    const timer = window.setInterval(again, 60_000);
    document.addEventListener('visibilitychange', again);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', again); };
  }, []);
  useEffect(() => {
    const client = webSupabaseEnabled() ? webBrowserClient() : null;
    if (!client) return;
    let live = true;
    void (client as unknown as SupabaseClient).rpc('my_support_unread', { p_mode: mode }).then(({ data, error }) => {
      const found = z.number().int().nonnegative().safeParse(data);
      if (!live || error || !found.success) return;
      seen[mode] = Math.min(seen[mode], found.data);
      setUnread(found.data);
    });
    return () => { live = false; };
  }, [mode, unreadCount, tick]);
  const opened = useCallback(() => { seen[mode] = unread; }, [mode, unread]);
  return { unread, fresh: unread > seen[mode], opened };
}
