'use client';

/** The preview of the WhatsApp card: ?window_preview=open, ending or closed in the address, and a signed-in super admin. For anyone else it does nothing. */
import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { WindowState } from '@askalert/core';
import { useAuth } from '../auth/auth-provider';
import { authClient } from '../auth/supabase-auth';

export function previewState(search: string): WindowState | null {
  const value = new URLSearchParams(search).get('window_preview');
  return value === 'open' || value === 'ending' || value === 'closed' ? value : null;
}

/** Without the word in the address nothing is asked. With it, one read-only question: is this a super admin who passed the second step? */
export function useWindowPreview(): WindowState | null {
  const { user } = useAuth();
  const userId = user?.id;
  const [state, setState] = useState<WindowState | null>(null);
  useEffect(() => {
    setState(null);
    const wanted = previewState(window.location.search);
    const client = authClient() as unknown as SupabaseClient | null;
    if (!wanted || !client || !userId) return;
    let live = true;
    void client.rpc('has_admin_role', { p_roles: ['admin_super'] }).then(({ data, error }) => {
      if (live && !error && data === true) setState(wanted);
    });
    return () => { live = false; };
  }, [userId]);
  return state;
}
