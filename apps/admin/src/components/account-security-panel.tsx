'use client';

import { useState } from 'react';
import { z } from 'zod';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';

const stateSchema = z.object({
  two_factor: z.boolean(),
  last_sign_in_at: z.string().nullable(),
  trusted_devices: z.number(),
  frozen: z.boolean(),
  frozen_at: z.string().nullable(),
  frozen_by: z.string().nullable(),
});

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' }) : 'never');

/** How an account signs in. Looking is recorded; only a super admin can freeze or unfreeze, which the database checks. */
export function AccountSecurityPanel({ canFreeze }: { canFreeze: boolean }) {
  const [account, setAccount] = useState('');
  const [reason, setReason] = useState('');
  const [state, setState] = useState<z.infer<typeof stateSchema> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function look() {
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    const { data } = await adminRpc(sb, 'admin_account_security', { p_user_id: account.trim() });
    setBusy(false);
    const parsed = stateSchema.safeParse(data);
    setState(parsed.success ? parsed.data : null);
    setNotice(parsed.success ? null : 'No account with that record ID, or you cannot view it.');
  }

  async function setFrozen(frozen: boolean) {
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    const { error } = await adminRpc(sb, 'admin_set_account_freeze', { p_user_id: account.trim(), p_frozen: frozen, p_reason: reason });
    setBusy(false);
    if (error) {
      setNotice(error.message.includes('reason_needed') ? 'Give a reason of at least 10 characters.' : 'Nothing was changed.');
      return;
    }
    setReason('');
    await look();
  }

  return (
    <section className="space-y-3 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-extrabold text-foreground">Account security</h2>
      <Input
        label="Account record ID"
        value={account}
        onChange={(event) => {
          setAccount(event.target.value);
          setState(null);
        }}
      />
      <Button variant="secondary" loading={busy} onClick={() => void look()}>
        Look up
      </Button>
      {notice ? <p role="status" className="text-sm text-foreground">{notice}</p> : null}
      {state ? (
        <>
          <ul className="text-sm text-foreground">
            <li>Two-factor: {state.two_factor ? 'on' : 'off'}</li>
            <li>Last sign-in: {when(state.last_sign_in_at)}</li>
            <li>Trusted devices: {state.trusted_devices}</li>
            <li>Sign-in: {state.frozen ? `frozen since ${when(state.frozen_at)} (${state.frozen_by === 'staff' ? 'by staff' : 'owner replied BLOCK'})` : 'not frozen'}</li>
          </ul>
          {canFreeze ? (
            <>
              <Input label={state.frozen ? 'What you checked before unfreezing' : 'Reason for freezing'} value={reason} onChange={(event) => setReason(event.target.value)} />
              <Button loading={busy} onClick={() => void setFrozen(!state.frozen)}>
                {state.frozen ? 'Unfreeze' : 'Freeze and sign out'}
              </Button>
            </>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
