'use client';

import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';

type UnlinkClient = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: { ok?: boolean; reason?: string } | null; error: unknown }>;
};

const REASONS: Record<string, string> = {
  reason_needed: 'Give a reason of at least 10 characters.',
  no_match: 'No account has that ID with a number ending in those digits.',
  has_money_or_bookings: 'Refused: this account has payments or bookings.',
};

/** Owner only. The full number is never asked for or shown. */
export function UnlinkTestNumberPanel({ locked }: { locked: boolean }) {
  const [accountId, setAccountId] = useState('');
  const [last4, setLast4] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function unlink() {
    const client = adminBrowserClient() as unknown as UnlinkClient | null;
    if (!client) return;
    setBusy(true);
    const { data, error } = await client.rpc('admin_unlink_test_number', { p_account_id: accountId.trim(), p_last4: last4.trim(), p_reason: reason });
    setBusy(false);
    if (error || !data) setNotice('Only the owner can do this.');
    else setNotice(data.ok ? 'Number unlinked.' : (REASONS[data.reason ?? ''] ?? 'Nothing was changed.'));
  }

  return (
    <section className="space-y-3 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-extrabold text-foreground">Unlink a test number</h2>
      <p className="text-sm text-muted-foreground">For test accounts with no payments or bookings. Recorded in the audit log.</p>
      <Input label="Account record ID" value={accountId} disabled={locked} onChange={(event) => setAccountId(event.target.value)} />
      <Input label="Last 4 digits of the number" hint="For a WhatsApp username account, type: user" maxLength={4} value={last4} disabled={locked} onChange={(event) => setLast4(event.target.value)} />
      <Input label="Reason" value={reason} disabled={locked} onChange={(event) => setReason(event.target.value)} />
      {notice ? <p role="status" className="text-sm text-foreground">{notice}</p> : null}
      <Button type="button" className="min-h-11" loading={busy} disabled={locked} onClick={() => void unlink()}>
        Unlink number
      </Button>
    </section>
  );
}
