'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { formatNairaFromKobo } from '../lib/format-naira';
import { BLOCKED_WORDS, OUTSIDE_WORDS, planRefundSchema, refundProblem, type PlanRefund } from '../lib/plan-refund';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ConfirmDialog, LoadingRows, Notice, StatusBadge } from './admin-ui';
import { Gate } from './gate';

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' });

/** The figures and the rules for one plan payment, before anything is sent. */
export function PlanRefundFacts({ data }: { data: PlanRefund }) {
  const lines: [string, number][] = [
    ['Paid for the plan, VAT included', data.paid_minor],
    ['VAT in that amount', data.vat_minor],
    ['Payment processing fee paid', data.processing_fee_minor],
    ...(data.cost_kept_minor > 0 ? [['Provider charge taken from the price, not returned', data.cost_kept_minor] as [string, number]] : []),
    ['Processing fee returned', data.fee_refund_minor],
    ['The person gets back', data.refund_minor],
  ];
  return (
    <div className="space-y-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={data.eligible ? 'success' : 'warning'}>{data.eligible ? 'Within the refund policy' : data.blocked ? 'Cannot be refunded' : 'Outside the refund policy'}</StatusBadge>
        {data.plan ? <span className="font-semibold">{data.plan}</span> : null}
      </p>
      {data.blocked ? <p>{BLOCKED_WORDS[data.blocked] ?? 'This payment cannot be refunded.'}</p> : null}
      {data.reasons.length > 0 ? <ul className="list-disc space-y-1 pl-5">{data.reasons.map((r) => <li key={r}>{OUTSIDE_WORDS[r] ?? r}</li>)}</ul> : null}
      <p className="text-muted-foreground">Paid {when(data.paid_at)}. The refund window {data.reasons.includes('window_over') ? 'closed' : 'closes'} {when(data.window_ends_at)}.</p>
      <dl className="space-y-1">
        {lines.map(([label, value]) => <div key={label} className="flex justify-between gap-3 last:font-bold"><dt>{label}</dt><dd className="shrink-0 tabular-nums">{formatNairaFromKobo(value)}</dd></div>)}
      </dl>
      {data.askalert_cost_minor > 0 ? <Notice tone="warning">AskAlert loses {formatNairaFromKobo(data.askalert_cost_minor)}, because the provider keeps its charge while the processing fee is returned.</Notice> : null}
      {data.provider_cost_minor === null ? <p className="text-muted-foreground">The provider’s charge for this payment is not known yet.</p> : null}
    </div>
  );
}

/** Refund a plan: for a super admin and finance, on the user's page and on the payment page. */
export function PlanRefundPanel({ paymentId, onChanged }: { paymentId: string; onChanged?: () => void }) {
  const [data, setData] = useState<PlanRefund | null>(null);
  const [failed, setFailed] = useState(false);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [ask, setAsk] = useState<'refund' | 'approve' | 'reject' | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setFailed(true);
    const res = await adminRpc(client, 'admin_plan_refund_check', { p_payment_id: paymentId });
    const parsed = planRefundSchema.safeParse(res.data);
    setFailed(!parsed.success);
    if (parsed.success) setData(parsed.data);
  }, [paymentId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <Notice tone="warning">Could not check this refund.</Notice>;
  if (!data) return <LoadingRows rows={2} label="Checking the refund" />;
  const pending = data.requests.find((r) => r.status === 'pending');
  const long = reason.trim().length >= 10 && !busy;

  async function run() {
    const client = adminBrowserClient();
    if (!client || !data || !ask) return;
    setBusy(true);
    const res = ask === 'refund'
      ? await adminRpc<{ status?: string }>(client, 'admin_refund_plan', { p_payment_id: paymentId, p_goodwill: !data.eligible, p_reason: reason.trim() })
      : await adminRpc<{ status?: string }>(client, 'admin_decide_plan_refund', { p_request_id: pending?.id, p_outcome: ask, p_note: reason.trim() });
    setBusy(false);
    setAsk(null);
    setNotice(res.error ? { ok: false, text: refundProblem(res.error.message) } : { ok: true, text: res.data?.status === 'waiting_approval'
      ? 'Asked. Another super admin or finance person must approve it. The plan runs until then.'
      : res.data?.status === 'rejected' ? 'Rejected. The plan carries on.' : 'Approved. The plan has ended and the person was told. Send the money from Payments, under Refunds.' });
    if (!res.error) setReason('');
    await load();
    if (!res.error) onChanged?.();
  }

  return (
    <div className="space-y-4">
      {notice ? <Notice tone={notice.ok ? 'success' : 'warning'}>{notice.text}</Notice> : null}
      <PlanRefundFacts data={data} />
      {data.requests.length > 0 ? (
        <ul className="space-y-2 text-sm">
          {data.requests.map((r) => (
            <li key={r.id} className="rounded-xl border border-border p-3">
              <p className="font-semibold">{formatNairaFromKobo(r.amount_minor)}{r.goodwill ? ', goodwill' : ''}: {r.status === 'pending' ? 'waiting for a second person' : r.status === 'rejected' ? 'rejected' : r.refund_status === 'succeeded' ? 'sent' : 'approved, not sent yet'}</p>
              <p className="text-muted-foreground">Asked by {r.requested_by ?? 'staff'}, {when(r.requested_at)}: {r.reason}</p>
              {r.decided_at ? <p className="text-muted-foreground">{r.status === 'rejected' ? 'Rejected' : 'Approved'} by {r.decided_by ?? 'staff'}, {when(r.decided_at)}{r.decision_note ? `: ${r.decision_note}` : ''}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {pending || !data.blocked ? (
        <Gate rpc="admin_refund_plan">
          <div className="space-y-3">
            <Input label={pending ? 'Note' : 'Reason'} hint="At least 10 characters. Audited." value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              {pending ? (
                <>
                  <Button type="button" variant="secondary" className="min-h-11" disabled={busy || pending.mine} onClick={() => setAsk('approve')}>Approve refund</Button>
                  <Button type="button" variant="secondary" className="min-h-11" disabled={!long} onClick={() => setAsk('reject')}>Reject</Button>
                  {pending.mine ? <p className="w-full text-sm text-muted-foreground">You asked for this one, so someone else must approve it.</p> : null}
                </>
              ) : (
                <Button type="button" variant="secondary" className="min-h-11" disabled={!long} onClick={() => setAsk('refund')}>{data.eligible ? 'Refund plan' : 'Refund plan as goodwill'}</Button>
              )}
            </div>
          </div>
        </Gate>
      ) : null}
      <ConfirmDialog open={ask !== null} busy={busy} danger={ask !== 'reject'}
        title={ask === 'reject' ? 'Reject this refund?' : `Refund ${formatNairaFromKobo(pending?.amount_minor ?? data.refund_minor)}?`}
        confirmLabel={ask === 'reject' ? 'Reject' : ask === 'approve' ? 'Approve refund' : 'Refund plan'}
        description={ask === 'reject' ? 'The plan carries on and nothing is sent.'
          : `${formatNairaFromKobo(data.price_refund_minor)} for the plan${data.fee_refund_minor > 0 ? ` and ${formatNairaFromKobo(data.fee_refund_minor)} processing fee` : `. The ${formatNairaFromKobo(data.processing_fee_minor)} processing fee is not returned`}. ${
            data.second_approval && ask === 'refund' ? 'A second person must approve it first.' : data.waiting ? 'This plan will not start.' : 'The plan ends at once.'} Bought credit does not change.`}
        onConfirm={() => void run()} onCancel={() => setAsk(null)} />
    </div>
  );
}
