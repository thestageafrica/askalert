'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { bankReviewListSchema, reasonError, type BankReviewRow } from '../../lib/bank-reviews';

export function BankReviewDesk() {
  const [rows, setRows] = useState<BankReviewRow[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { data, error: rpcError } = await adminRpc(sb, 'admin_list_bank_reviews', { p_status: 'pending_review' });
    const parsed = bankReviewListSchema.safeParse(data);
    setRows(rpcError || !parsed.success ? [] : parsed.data);
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const decide = async (id: string, approve: boolean) => {
    const bad = reasonError(reason);
    if (bad) { setError(bad); return; }
    const sb = adminBrowserClient();
    if (!sb) { setError('Sign in required.'); return; }
    setBusy(true);
    setError(null);
    const { error: rpcError } = await adminRpc(sb, 'admin_decide_bank_review', { p_check_id: id, p_approve: approve, p_reason: reason.trim() });
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message.includes('permission_denied') ? 'Only operations or super admins can decide.' : 'Could not save the decision. Try again.');
      return;
    }
    setNotice(approve ? 'Approved. The vendor has been told to finish.' : 'Not approved. The vendor has been told.');
    setOpenId(null);
    setReason('');
    void reload();
  };

  return (
    <section className="space-y-4" aria-labelledby="bank-reviews">
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6">
        <h2 id="bank-reviews" className="text-2xl font-extrabold tracking-tight">Payout account checks</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          A vendor added a bank account whose name is not the same as the verified name. Check the name, then approve or not. Every decision needs a reason.
        </p>
      </header>
      {notice ? <p className="text-sm text-muted-foreground" role="status">{notice}</p> : null}
      {rows === null ? (
        <div className="h-16 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No accounts waiting for a check.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id} className="rounded-xl border border-border bg-card p-4 text-sm">
              <p className="font-semibold">{r.vendor_name ?? 'Vendor'}</p>
              <p className="mt-1">Verified name: <strong>{r.verified_name ?? 'not set'}</strong></p>
              <p>Name on the account: <strong>{r.account_name}</strong></p>
              <p className="text-muted-foreground">{r.bank_name} · ending {r.last4}{r.has_account ? ' · replaces the saved account' : ''}</p>
              <div className="mt-3">
                <Button type="button" className="min-h-11" variant="secondary" onClick={() => { setOpenId(openId === r.id ? null : r.id); setError(null); }}>
                  {openId === r.id ? 'Close' : 'Decide'}
                </Button>
              </div>
              {openId === r.id ? (
                <div className="mt-3 space-y-3 rounded-xl border border-border/60 bg-card-muted p-3">
                  <label className="block text-xs font-semibold">
                    Reason (kept on the record)
                    <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" />
                  </label>
                  {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" className="min-h-11" loading={busy} onClick={() => void decide(r.id, true)}>Approve</Button>
                    <Button type="button" className="min-h-11" variant="ghost" loading={busy} onClick={() => void decide(r.id, false)}>Do not approve</Button>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
