'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';

type Waiting = { id: string; account: string; kind: 'staff' | 'user'; reason: string; execute_after: string; mine: boolean };

type ResetClient = {
  rpc: (name: string) => PromiseLike<{ data: Waiting[] | null; error: unknown }>;
  functions: { invoke: (name: string, options: { body: Record<string, string> }) => PromiseLike<{ data: { ok?: boolean; code?: string } | null; error: unknown }> };
};

const REASONS: Record<string, string> = {
  reason_needed: 'Give a reason of at least 10 characters.',
  identity_note_needed: 'For a user, note how you checked who they are (at least 10 characters).',
  no_two_factor: 'That account does not have two-factor on.',
  already_waiting: 'A reset is already waiting for that account.',
  not_yourself: 'You cannot reset your own two-factor.',
  second_admin_needed: 'Only a second super admin can skip the wait.',
  no_account: 'Enter the account record ID.',
};

const client = () => adminBrowserClient() as unknown as ResetClient | null;

/** Super admin only. The server and database check that again. */
export function TwoFactorResetPanel({ locked }: { locked: boolean }) {
  const [account, setAccount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = (await client()?.rpc('admin_mfa_reset_list')) ?? { data: null };
    setWaiting(data ?? []);
  }, []);

  useEffect(() => {
    if (!locked) void load();
  }, [load, locked]);

  async function send(body: Record<string, string>, done: string) {
    const supabase = client();
    if (!supabase) return;
    setBusy(true);
    const { data, error } = await supabase.functions.invoke('account-security', { body });
    setBusy(false);
    setNotice(!error && data?.ok ? done : (REASONS[data?.code ?? ''] ?? 'Nothing was changed.'));
    await load();
  }

  return (
    <section className="space-y-3 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-extrabold text-foreground">Reset two-factor</h2>
      <p className="text-sm text-muted-foreground">
        For someone who lost their app and recovery codes. It waits 24 hours, they are emailed a cancel link, and it is recorded in the audit log.
      </p>
      <Input label="Account record ID" value={account} disabled={locked} onChange={(event) => setAccount(event.target.value)} />
      <Input label="Reason" value={reason} disabled={locked} onChange={(event) => setReason(event.target.value)} />
      <Input label="How you checked who they are (needed for users)" value={note} disabled={locked} onChange={(event) => setNote(event.target.value)} />
      <Button disabled={locked} loading={busy} onClick={() => void send({ action: 'reset_request', account, reason, identity_note: note }, 'Reset is waiting.')}>
        Start reset
      </Button>
      {notice ? <p role="status" className="text-sm text-foreground">{notice}</p> : null}
      {waiting.length > 0 ? (
        <ul className="space-y-2">
          {waiting.map((row) => (
            <li key={row.id} className="rounded-xl border border-border p-3 text-sm text-foreground">
              <p className="break-all font-mono">{row.account}</p>
              <p>
                {row.kind}: {row.reason}. From {new Date(row.execute_after).toLocaleString('en-NG')}.
              </p>
              {row.mine ? null : (
                <Button variant="secondary" loading={busy} onClick={() => void send({ action: 'reset_skip', id: row.id }, 'Wait skipped.')}>
                  Skip the wait
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
