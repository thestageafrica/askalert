'use client';

import { Gate } from '../gate';
import { RecordCode, RecordPeople } from '../record-code';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { bankReviewListSchema, reasonError, MIN_REASON, type BankReviewRow } from '../../lib/bank-reviews';
import { ConfirmDialog, EmptyState, FILTER_FIELD_CLASS, KeyFacts, LoadingRows, Notice, Panel, StatusBadge } from '../admin-ui';

type Decision = { id: string; approve: boolean };

export function BankReviewDesk({ onCount }: { onCount?: (count: number) => void }) {
  const [rows, setRows] = useState<BankReviewRow[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<Decision | null>(null);

  const reload = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { data, error: rpcError } = await adminRpc(sb, 'admin_list_bank_reviews', { p_status: 'pending_review' });
    const parsed = bankReviewListSchema.safeParse(data);
    const list = rpcError || !parsed.success ? [] : parsed.data;
    setRows(list);
    onCount?.(list.length);
  }, [onCount]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const ask = (id: string, approve: boolean) => {
    const bad = reasonError(reason);
    if (bad) {
      setError(bad);
      return;
    }
    setError(null);
    setAsking({ id, approve });
  };

  const decide = async ({ id, approve }: Decision) => {
    const sb = adminBrowserClient();
    if (!sb) {
      setError('Sign in required.');
      setAsking(null);
      return;
    }
    setBusy(true);
    setError(null);
    const { error: rpcError } = await adminRpc(sb, 'admin_decide_bank_review', { p_check_id: id, p_approve: approve, p_reason: reason.trim() });
    setBusy(false);
    setAsking(null);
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
    <Panel
      id="bank-reviews"
      title="Payout account checks"
      description="A vendor added a bank account whose name is not the same as the verified name. Check the name, then approve or not. Every decision needs a reason."
    >
      <div className="space-y-4">
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {rows === null ? (
          <LoadingRows rows={1} label="Loading account checks" />
        ) : rows.length === 0 ? (
          <EmptyState title="No accounts waiting" description="New payout accounts that need a name check show up here." />
        ) : (
          <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 xl:grid-cols-2">
            {rows.map((r) => (
              <li key={r.id} className="min-w-0 rounded-2xl border border-border/70 bg-card p-4 text-sm shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-extrabold">{r.vendor_name ?? 'Vendor'} <RecordCode id={r.vendor_profile_id} /> <RecordPeople id={r.vendor_profile_id} /></p>
                  <StatusBadge tone="warning">Needs a name check</StatusBadge>
                </div>
                <div className="mt-3 rounded-xl bg-card-muted/50 p-3">
                  <KeyFacts
                    columns={2}
                    items={[
                      { label: 'Verified name', value: r.verified_name ?? 'Not set' },
                      { label: 'Name on the account', value: r.account_name },
                      { label: 'Bank', value: r.bank_name },
                      { label: 'Account', value: <span className="font-mono">•••• {r.last4}</span> },
                    ]}
                  />
                </div>
                {r.has_account ? <p className="mt-2 text-xs text-muted-foreground">This replaces the saved account.</p> : null}
                <div className="mt-3">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setOpenId(openId === r.id ? null : r.id);
                      setError(null);
                    }}
                  >
                    {openId === r.id ? 'Close' : 'Decide'}
                  </Button>
                </div>
                {openId === r.id ? (
                  <div className="mt-3 space-y-3 rounded-xl border border-border/60 bg-card-muted/40 p-3">
                    <label className="block text-xs font-bold">
                      Reason (kept on the record)
                      <textarea
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        rows={3}
                        className={`${FILTER_FIELD_CLASS} mt-1 py-2 text-sm font-normal`}
                      />
                      <span className="mt-1 block font-normal text-muted-foreground">At least {MIN_REASON} characters.</span>
                    </label>
                    {error ? <Notice tone="danger">{error}</Notice> : null}
                    <div className="flex flex-wrap gap-2">
                      <Gate rpc="admin_decide_bank_review"><Button type="button" onClick={() => ask(r.id, true)}>
                        Approve
                      </Button></Gate>
                      <Gate rpc="admin_decide_bank_review"><Button type="button" variant="secondary" onClick={() => ask(r.id, false)}>
                        Do not approve
                      </Button></Gate>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={asking !== null}
        busy={busy}
        danger={asking?.approve === false}
        title={asking?.approve ? 'Approve this payout account?' : 'Do not approve this account?'}
        description={
          asking?.approve
            ? 'The vendor is told to finish setting up and can then be paid to this account.'
            : 'The vendor is told the account was not approved and must add another.'
        }
        confirmLabel={asking?.approve ? 'Approve' : 'Do not approve'}
        onCancel={() => setAsking(null)}
        onConfirm={() => asking && void decide(asking)}
      />
    </Panel>
  );
}
