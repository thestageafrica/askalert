'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import { listEarnings, type Earning } from '../../lib/vendor/earnings-remote';

/** rows: undefined while loading, null when they could not be read. */
export function useEarnings() {
  const { user, supabaseConfigured } = useAuth();
  const [rows, setRows] = useState<Earning[] | null | undefined>(undefined);

  const load = useCallback(async () => {
    const client = authClient();
    if (!supabaseConfigured || !client || !user) {
      setRows([]);
      return;
    }
    setRows(await listEarnings(client));
  }, [supabaseConfigured, user]);

  useEffect(() => {
    void load();
  }, [load]);

  return { rows, reload: load };
}
