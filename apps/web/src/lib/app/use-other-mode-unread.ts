'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '../auth/auth-provider';
import { webBrowserClient, webSupabaseEnabled } from '../supabase-browser';
import { fetchUnreadCount } from './notifications-remote';

/** Returns the unread notification count for the specified mode (the OTHER mode). */
export function useOtherModeUnread(otherMode: 'buyer' | 'vendor'): number {
  const { user, ready: authReady } = useAuth();
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!authReady || !webSupabaseEnabled() || !user?.id) {
      setCount(0);
      return;
    }
    const client = webBrowserClient();
    if (!client) return;
    fetchUnreadCount(client, otherMode)
      .then(setCount)
      .catch(() => setCount(0));
  }, [authReady, user?.id, otherMode]);

  return count;
}
