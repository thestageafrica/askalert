import { useEffect, useState } from 'react';
import { authClient } from '../auth/supabase-auth';
import { webSupabaseEnabled } from '../supabase-browser';

/**
 * The badge on the checkout pull-up. People never see database values such as DIRECT_SPLIT: in sandbox
 * mode they see "Direct split · Sandbox", in live mode (or while the mode is not known) nothing at all.
 */
export function modeBadge(sandbox: boolean | null): string | null {
  return sandbox === true ? 'Direct split · Sandbox' : null;
}

/** true / false from the server, null while it is not known. Unknown shows no badge. */
export function usePaymentSandbox(): boolean | null {
  const [sandbox, setSandbox] = useState<boolean | null>(null);
  useEffect(() => {
    const client = authClient();
    if (!webSupabaseEnabled() || !client) return;
    let live = true;
    void (client as unknown as { rpc: (n: string) => Promise<{ data: unknown }> })
      .rpc('payment_mode_public')
      .then(({ data }) => {
        const v = (data as { sandbox?: unknown } | null)?.sandbox;
        if (live && typeof v === 'boolean') setSandbox(v);
      });
    return () => {
      live = false;
    };
  }, []);
  return sandbox;
}
