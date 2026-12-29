'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import { longDate, reopenCase, type SupportCase } from '../../lib/app/support-remote';

/** In place of the reply box on a finished message, for the few days it can still be opened again. */
export function ReopenCase({ item, onChanged }: { item: SupportCase; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reopen = async () => {
    const client = authClient();
    if (!client) return;
    setBusy(true);
    setError(null);
    const result = await reopenCase(client, item);
    if (result.ok) await onChanged();
    else setError(result.error);
    setBusy(false);
  };
  return (
    <div className="space-y-2 border-t border-border/60 bg-card-muted px-5 py-4 text-center">
      <p className="text-sm text-foreground">Still not sorted? You can open this again until {longDate(item.reopen_until ?? '')}.</p>
      <Button type="button" variant="secondary" className="min-h-11" loading={busy} onClick={() => void reopen()}>
        Open it again
      </Button>
      {error ? (
        <p role="alert" className="text-xs font-semibold text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
