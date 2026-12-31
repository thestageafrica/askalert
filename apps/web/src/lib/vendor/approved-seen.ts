'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/auth-provider';
import { authClient } from '../auth/supabase-auth';

/** On the person's own settings row, so closing the message on one phone closes it on all of them. */
const SEEN = 'vendor_approved_seen';
const local = (userId: string) => `aa_${SEEN}:${userId.slice(0, 8)}`;

/** Should "You are approved" show? Null until that is known, so it never flashes. Asks the server only until this phone knows it was closed. */
export function useApprovedSeen(approved: boolean): { seen: boolean | null; dismiss: () => void } {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [seen, setSeen] = useState<boolean | null>(null);

  const remember = useCallback((id: string) => {
    setSeen(true);
    try {
      window.localStorage.setItem(local(id), '1');
    } catch {
      // Asked again next time.
    }
  }, []);

  useEffect(() => {
    if (!approved || !userId) return;
    try {
      if (window.localStorage.getItem(local(userId))) return setSeen(true);
    } catch {
      // Ask the server.
    }
    let off = false;
    void authClient()?.from('user_settings').select('notification_prefs').eq('user_id', userId).maybeSingle().then(({ data }) => {
      if (off) return;
      const prefs = data?.notification_prefs;
      if (prefs && typeof prefs === 'object' && !Array.isArray(prefs) && prefs[SEEN] === true) remember(userId);
      else setSeen(false);
    });
    return () => {
      off = true;
    };
  }, [approved, userId, remember]);

  const dismiss = useCallback(() => {
    if (!userId) return setSeen(true);
    remember(userId);
    const client = authClient();
    if (!client) return;
    void client.from('user_settings').select('notification_prefs').eq('user_id', userId).maybeSingle().then(({ data }) => {
      const prefs = data?.notification_prefs;
      const kept = prefs && typeof prefs === 'object' && !Array.isArray(prefs) ? prefs : {};
      return client.from('user_settings').upsert({ user_id: userId, notification_prefs: { ...kept, [SEEN]: true } }, { onConflict: 'user_id' });
    });
  }, [userId, remember]);

  return { seen, dismiss };
}
