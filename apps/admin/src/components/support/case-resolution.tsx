'use client';

import { useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { useAdminStore } from '../../lib/admin-store';
import {
  CLAIM_OUTCOMES,
  DECISION_LABELS,
  buildDecisionArgs,
  decisionExplainer,
  disputeErrorText,
  nairaToKobo,
  type DisputeDecision,
  type DisputeRow,
} from '../../lib/booking-disputes';
import { ConfirmDialog, FILTER_FIELD_CLASS, Notice, StatGrid, StatTile } from '../admin-ui';

const DECISIONS: ReadonlyArray<{ value: DisputeDecision; title: string; tone: string }> = [
  { value: 'refund_full', title: 'Refund in full', tone: 'The buyer is right' },
  { value: 'refund_partial', title: 'Refund part', tone: 'Split the difference' },
  { value: 'release_to_vendor', title: 'Release to the vendor', tone: 'The vendor is right' },
];

const REASON_STARTERS = [
  'Evidence supports the buyer: the work was not done as agreed.',
  'Evidence supports the vendor: the work was done as agreed.',
  'Both sides share the blame, so the cost is split.',
];

/** Decide a live booking issue: refund, refund part, or release to the vendor. */
export function BookingIssueResolution({ row, onDone }: { row: DisputeRow; onDone: (message: string) => void }) {
  const { role } = useAdminStore();
  const mayDecide = role === 'super_admin' || role === 'operations';
  const left = Math.max(row.paid_minor - row.refunded_minor, 0);
  const [decision, setDecision] = useState<DisputeDecision>('release_to_vendor');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const partialKobo = nairaToKobo(amount);
  const built = buildDecisionArgs(row.id, decision, amount, reason, row);

  const review = () => {
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError(null);
    setAsking(true);
  };

  const submit = async () => {
    if (!built.ok) return;
    const sb = adminBrowserClient();
    if (!sb) {
      setError('Sign in required.');
      setAsking(false);
      return;
    }
    setBusy(true);
    const { error: rpcError } = await adminRpc(sb, 'admin_resolve_booking_dispute', built.args);
    setBusy(false);
    setAsking(false);
    if (rpcError) {
      setError(disputeErrorText(rpcError.message));
      return;
    }
    onDone('Decision saved. The buyer and the vendor have been told.');
  };

  if (!mayDecide) {
    return <Notice tone="info">Only operations or super admins can decide a booking issue. You can read the case and reply.</Notice>;
  }

  return (
    <div className="space-y-4">
      <StatGrid className="grid-cols-2 lg:grid-cols-4">
        <StatTile label="Paid" value={formatNairaFromKobo(row.paid_minor)} />
        <StatTile label="Refunded" value={formatNairaFromKobo(row.refunded_minor)} />
        <StatTile label="Left to refund" value={formatNairaFromKobo(left)} tone={left ? 'warning' : 'neutral'} />
        <StatTile label="Vendor payout waiting" value={formatNairaFromKobo(row.frozen_payout_minor)} tone={row.frozen_payout_minor ? 'warning' : 'neutral'} />
      </StatGrid>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-extrabold">Your decision</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {DECISIONS.map((d) => (
            <label
              key={d.value}
              className={cn(
                'flex min-h-11 cursor-pointer flex-col gap-0.5 rounded-xl border p-3 text-left transition focus-within:ring-2 focus-within:ring-orange-500',
                decision === d.value ? 'border-orange-500 bg-orange-500/10' : 'border-border bg-card hover:border-orange-500/40',
              )}
            >
              <input type="radio" name={`decision-${row.id}`} className="sr-only" checked={decision === d.value} onChange={() => setDecision(d.value)} />
              <span className="text-sm font-extrabold">{d.title}</span>
              <span className="text-xs text-muted-foreground">{d.tone}</span>
            </label>
          ))}
        </div>
        <p className="rounded-xl bg-card-muted/60 px-3 py-2 text-xs text-muted-foreground">{decisionExplainer(decision, row)}</p>
      </fieldset>

      {decision === 'refund_partial' ? (
        <label className="block text-sm font-medium">
          Amount to refund (₦)
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${FILTER_FIELD_CLASS} mt-1.5`} />
          <span className="mt-1 block text-xs text-muted-foreground">
            {partialKobo ? (
              partialKobo > left ? (
                <span className="font-semibold text-danger">More than the {formatNairaFromKobo(left)} left to refund.</span>
              ) : (
                `The buyer gets ${formatNairaFromKobo(partialKobo)} back. Up to ${formatNairaFromKobo(left)} can be refunded.`
              )
            ) : (
              `Up to ${formatNairaFromKobo(left)} can be refunded.`
            )}
          </span>
        </label>
      ) : null}

      <div>
        <label htmlFor={`reason-${row.id}`} className="block text-sm font-medium">
          Reason for the decision (kept on the record, at least 10 characters)
        </label>
        <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-1" aria-label="Reason starters">
          {REASON_STARTERS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setReason((prev) => (prev ? `${prev} ${t}` : t))}
              className="min-h-9 shrink-0 rounded-full border border-border px-3 text-xs font-semibold hover:border-orange-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            >
              {t.length > 40 ? `${t.slice(0, 38)}…` : t}
            </button>
          ))}
        </div>
        <textarea id={`reason-${row.id}`} rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} className={`${FILTER_FIELD_CLASS} py-2 text-sm`} />
        <p className="mt-1 text-[11px] text-muted-foreground">{reason.trim().length} / 1000</p>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button type="button" onClick={review}>
        Review and save decision
      </Button>

      <ConfirmDialog
        open={asking}
        busy={busy}
        danger={decision !== 'release_to_vendor'}
        title={`${DECISION_LABELS[decision]}?`}
        description={decisionExplainer(decision, row)}
        confirmLabel="Save decision"
        onCancel={() => setAsking(false)}
        onConfirm={() => void submit()}
      >
        <p className="rounded-xl bg-card-muted/60 p-3 text-xs text-muted-foreground">
          Both the buyer and the vendor are told, and the decision is recorded with your reason. It cannot be changed afterwards.
        </p>
      </ConfirmDialog>
    </div>
  );
}

/** Close a claim that is not tied to a paused booking. */
export function ClaimResolution({ claimId, onDone }: { claimId: string; onDone: (message: string) => void }) {
  const { role } = useAdminStore();
  const may = role === 'super_admin' || role === 'operations' || role === 'support';
  const [outcome, setOutcome] = useState<(typeof CLAIM_OUTCOMES)[number]['value']>('no_action');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const meta = CLAIM_OUTCOMES.find((o) => o.value === outcome) ?? CLAIM_OUTCOMES[0];
  const kobo = nairaToKobo(amount);

  if (!may) return <Notice tone="info">Your role can read this case but not close it.</Notice>;

  const review = () => {
    if (note.trim().length < 10) return setError('Write a note of at least 10 characters. The buyer can read it.');
    if (meta.needsAmount && !kobo) return setError('Enter the amount in naira.');
    setError(null);
    setAsking(true);
  };

  const submit = async () => {
    const sb = adminBrowserClient();
    if (!sb) return setError('Sign in required.');
    setBusy(true);
    const { error: rpcError } = await adminRpc(sb, 'admin_resolve_claim', {
      p_claim_id: claimId,
      p_outcome: outcome,
      p_note: note.trim(),
      p_amount_minor: meta.needsAmount ? kobo : null,
    });
    setBusy(false);
    setAsking(false);
    if (rpcError) return setError(disputeErrorText(rpcError.message));
    onDone('Case closed. The buyer has been told.');
  };

  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium">
        Outcome
        <select value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)} className={`${FILTER_FIELD_CLASS} mt-1.5`}>
          {CLAIM_OUTCOMES.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-muted-foreground">{meta.help}</span>
      </label>
      {meta.needsAmount ? (
        <label className="block text-sm font-medium">
          Amount (₦)
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${FILTER_FIELD_CLASS} mt-1.5`} />
        </label>
      ) : null}
      <label className="block text-sm font-medium">
        Note (at least 10 characters)
        <textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className={`${FILTER_FIELD_CLASS} mt-1.5 py-2 text-sm`} />
      </label>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button type="button" onClick={review}>
        Review and close case
      </Button>
      <ConfirmDialog
        open={asking}
        busy={busy}
        title={`${meta.label}?`}
        description={`${meta.help}${meta.needsAmount && kobo ? ` Amount: ${formatNairaFromKobo(kobo)}.` : ''}`}
        confirmLabel="Close the case"
        onCancel={() => setAsking(false)}
        onConfirm={() => void submit()}
      />
    </div>
  );
}
