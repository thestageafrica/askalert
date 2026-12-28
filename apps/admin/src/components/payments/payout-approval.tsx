'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { moneyProblem, type MoneyProblem } from '../../lib/money-errors';
import { approvalsSchema, trailLines, voidReason, type ApprovalRequest, type Approvals } from '../../lib/payout-approval';
import { useAdminStore } from '../../lib/admin-store';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { FILTER_FIELD_CLASS } from '../admin-ui';
import { MoneyProblemNotice } from '../money-problem';

export async function fetchApprovals(payoutIds: string[] | null): Promise<Approvals | null> {
  const sb = adminBrowserClient();
  if (!sb) return null;
  const { data } = await adminRpc(sb, 'admin_payout_approvals', { p_payout_ids: payoutIds });
  const parsed = approvalsSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

/** A current authenticator code, so the approval is made by the person holding the phone now. */
async function enterCode(code: string): Promise<boolean> {
  const sb = adminBrowserClient();
  if (!sb) return false;
  const { data } = await sb.auth.mfa.listFactors();
  const factor = data?.totp.find((f) => f.status === 'verified');
  if (!factor) return false;
  const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  return !error;
}

/** The waiting request on a payout card, with only the buttons this person may use. */
export function ApprovalBox({ request, onDone }: { request: ApprovalRequest; onDone: (message: string) => void }) {
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MoneyProblem | null>(null);

  const call = async (fn: string, args: Record<string, unknown>, done: string) => {
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    setProblem(null);
    if (fn === 'admin_approve_payout' && !(await enterCode(code))) {
      setBusy(false);
      setProblem({ text: 'That authenticator code did not work. Enter the current one.' });
      return;
    }
    const { data, error } = await adminRpc(sb, fn, args);
    setBusy(false);
    setCode('');
    if (error) {
      setProblem(moneyProblem(error.message));
      return;
    }
    const reply = data as { ok?: boolean; code?: string; reason?: string } | null;
    if (reply?.ok === false) {
      onDone(reply.code === 'void' ? `Not released. ${voidReason(reply.reason ?? null)} Ask for the release again.` : 'This request is no longer waiting.');
    } else onDone(done);
  };

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-border bg-card-muted p-3" aria-label="Second approval">
      <p className="text-sm font-extrabold">Waiting for second approval</p>
      <p className="text-xs text-muted-foreground">{trailLines(request)[0]}</p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Vendor record</dt><dd className="font-semibold">{request.vendor_code ?? '—'}</dd>
        <dt className="text-muted-foreground">Payout amount</dt><dd className="font-semibold">{formatNairaFromKobo(request.amount_minor)}</dd>
        <dt className="text-muted-foreground">Payout fee</dt><dd className="font-semibold">{formatNairaFromKobo(request.fee_minor)}</dd>
        <dt className="text-muted-foreground">Method</dt><dd className="font-semibold">{request.method === 'transfer' ? 'Bank transfer by AskAlert' : 'By hand'}</dd>
        <dt className="text-muted-foreground">Settlement</dt><dd className="font-semibold capitalize">{request.settlement_state}</dd>
        <dt className="text-muted-foreground">Bank account</dt>
        <dd className="font-semibold">{request.account_last4 ? `ending ${request.account_last4}, ${request.bank_verified ? 'verified' : 'not verified'}` : 'none'}</dd>
      </dl>
      {request.mine ? <p className="text-xs font-semibold">Waiting for another approver.</p> : null}
      {request.can_approve ? (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" aria-label="Authenticator code" className={`${FILTER_FIELD_CLASS} w-36 text-sm`} />
            <Button type="button" disabled={busy || code.length !== 6} onClick={() => void call('admin_approve_payout', { p_approval_id: request.id }, 'Approved and released.')}>Approve</Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Reason for rejecting (10 characters or more)" aria-label="Reason for rejecting" className={`${FILTER_FIELD_CLASS} min-w-40 flex-1 text-sm`} />
            <Button type="button" variant="secondary" disabled={busy || reason.trim().length < 10} onClick={() => void call('admin_reject_payout_approval', { p_approval_id: request.id, p_reason: reason.trim() }, 'Rejected. The payout is ready to release again.')}>Reject</Button>
          </div>
        </>
      ) : null}
      {request.can_cancel ? (
        <Button type="button" variant="ghost" disabled={busy} onClick={() => void call('admin_cancel_payout_approval', { p_approval_id: request.id }, 'Cancelled. The payout is ready to release again.')}>Cancel request</Button>
      ) : null}
      {problem ? <MoneyProblemNotice problem={problem} /> : null}
    </div>
  );
}

export function ApprovalTrail({ requests }: { requests: readonly ApprovalRequest[] }) {
  if (requests.length === 0) return null;
  return (
    <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground" aria-label="Approval trail">
      {requests.flatMap((r) => trailLines(r).map((line, i) => <li key={`${r.id}-${i}`}>{line}</li>))}
    </ul>
  );
}

/** The trail for the payouts of one payment. */
export function PaymentApprovalTrail({ payoutIds }: { payoutIds: string[] }) {
  const [approvals, setApprovals] = useState<Approvals | null>(null);
  const key = payoutIds.join(',');
  useEffect(() => {
    if (key) void fetchApprovals(key.split(',')).then(setApprovals);
  }, [key]);
  return <ApprovalTrail requests={approvals?.requests ?? []} />;
}

/** The rule itself. Only a super admin changes it; everyone who sees payouts can read it. */
export function ApprovalSettings({ onSaved }: { onSaved: () => void }) {
  const isSuper = useAdminStore().role === 'super_admin';
  const [current, setCurrent] = useState<Approvals | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [naira, setNaira] = useState('');
  const [hours, setHours] = useState('');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<MoneyProblem | null>(null);

  const load = useCallback(async () => {
    const found = await fetchApprovals([]);
    if (!found) return;
    setCurrent(found);
    setEnabled(found.enabled);
    setNaira(String(found.threshold_minor / 100));
    setHours(String(found.expiry_hours));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { error } = await adminRpc(sb, 'admin_set_payout_approval_settings', {
      p_enabled: enabled, p_threshold_minor: Math.round(Number(naira) * 100), p_expiry_hours: Number(hours), p_reason: reason.trim(),
    });
    setProblem(error ? moneyProblem(error.message) : null);
    setNotice(error ? null : 'Saved. Super admins have been told.');
    if (error) return;
    setReason('');
    await load();
    onSaved();
  };

  if (!current) return null;
  return (
    <details className="rounded-xl border border-border/60 p-3">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">
        Second approver: {current.enabled ? `on from ${formatNairaFromKobo(current.threshold_minor)}` : 'off'}
      </summary>
      <fieldset className="mt-2 space-y-2" disabled={!isSuper}>
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
          <input type="checkbox" className="size-5" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Large payouts need a second approver
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-muted-foreground">
            From this amount (₦)
            <input type="number" min="0" value={naira} onChange={(e) => setNaira(e.target.value)} className={`${FILTER_FIELD_CLASS} mt-1 w-40 text-sm`} />
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            A request expires after (hours)
            <input type="number" min="1" max="720" value={hours} onChange={(e) => setHours(e.target.value)} className={`${FILTER_FIELD_CLASS} mt-1 w-32 text-sm`} />
          </label>
        </div>
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Reason for the change" aria-label="Reason for the change" className={`${FILTER_FIELD_CLASS} w-full text-sm`} />
        <Button type="button" disabled={reason.trim().length < 5} onClick={() => void save()}>Save</Button>
      </fieldset>
      {isSuper ? null : <p className="mt-1 text-xs font-semibold text-muted-foreground">Ask a super admin</p>}
      {notice ? <p className="mt-2 text-xs font-semibold">{notice}</p> : null}
      {problem ? <MoneyProblemNotice problem={problem} /> : null}
    </details>
  );
}
