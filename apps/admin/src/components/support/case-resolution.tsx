'use client';

import { useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { enterCode } from '../../lib/authenticator-code';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { useAdminStore } from '../../lib/admin-store';
import { can } from '../../lib/permissions';
import {
  CLAIM_OUTCOMES,
  DECISION_LABELS,
  buildDecisionArgs,
  decisionExplainer,
  disputeClocks,
  disputeErrorText,
  historyLine,
  needsAmount,
  nairaToKobo,
  type DisputeDecision,
  type DisputeRow,
} from '../../lib/booking-disputes';
import { ConfirmDialog, FILTER_FIELD_CLASS, Notice, StatGrid, StatTile, StatusBadge } from '../admin-ui';

const DECISIONS: ReadonlyArray<{ value: DisputeDecision; tone: string }> = [
  { value: 'refund_full', tone: 'The buyer is right' },
  { value: 'refund_partial', tone: 'Part was not done' },
  { value: 'split', tone: 'Both share it, and it ends' },
  { value: 'release_to_vendor', tone: 'The vendor is right' },
  { value: 'redo', tone: 'Give it another go' },
  { value: 'close', tone: 'Nothing to decide' },
];

const REASON_STARTERS = [
  'Evidence supports the buyer: the work was not done as agreed.',
  'Evidence supports the vendor: the work was done as agreed.',
  'Both sides share the blame, so the cost is split.',
];

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });

export function DisputeMoney({ row }: { row: DisputeRow }) {
  return (
    <StatGrid className="grid-cols-2 lg:grid-cols-4">
      <StatTile label="Paid" value={formatNairaFromKobo(row.paid_minor)} />
      <StatTile
        label="Refunded"
        value={formatNairaFromKobo(row.refunded_minor)}
        hint={row.refund_waiting_minor ? `${formatNairaFromKobo(row.refund_waiting_minor)} in the refund queue` : undefined}
        tone={row.refund_waiting_minor ? 'warning' : 'neutral'}
      />
      <StatTile label="Left to refund" value={formatNairaFromKobo(row.left_minor)} tone={row.left_minor ? 'warning' : 'neutral'} />
      <StatTile
        label="Vendor payout waiting"
        value={formatNairaFromKobo(row.payout_waiting_minor)}
        hint={row.payout_sent_minor ? `${formatNairaFromKobo(row.payout_sent_minor)} already sent` : undefined}
        tone={row.payout_waiting_minor ? 'warning' : 'neutral'}
      />
    </StatGrid>
  );
}

export function DisputeClocks({ row, now }: { row: DisputeRow; now?: number }) {
  const clocks = disputeClocks(row, now);
  if (clocks.length === 0 && !row.reopened_count) return null;
  return (
    <div className="flex flex-wrap gap-2" aria-label="Time limits">
      {row.escalated_at ? <StatusBadge tone="danger">With a super admin</StatusBadge> : null}
      {row.reopened_count ? <StatusBadge tone="accent">Opened again</StatusBadge> : null}
      {clocks.map((c) => (
        <StatusBadge key={c.label} tone={c.late ? 'danger' : 'neutral'}>
          {c.label}: {c.late ? `late since ${when(c.at)}` : when(c.at)}
        </StatusBadge>
      ))}
    </div>
  );
}

export function DisputeHistory({ row }: { row: DisputeRow }) {
  if (!row.history?.length) return null;
  return (
    <ul aria-label="What happened to this case" className="space-y-0.5 text-xs text-muted-foreground">
      {row.history.map((h, i) => (
        <li key={`${h.at}-${i}`}>
          {when(h.at)} · {historyLine(h)}
        </li>
      ))}
    </ul>
  );
}

/** A large decision, waiting for someone other than the person who made it. */
function WaitingForSecond({ row, onDone }: { row: DisputeRow; onDone: (message: string) => void }) {
  const { role } = useAdminStore();
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = row.proposal;
  if (!p) return null;
  const may = can(role, 'admin_decide_dispute_proposal') && !p.mine && !row.not_mine;

  const decide = async (approve: boolean) => {
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    setError(null);
    if (approve && !(await enterCode(code))) {
      setBusy(false);
      setError('That authenticator code did not work. Enter the current one.');
      return;
    }
    const { data, error: rpcError } = await adminRpc<{ ok?: boolean; code?: string }>(sb, 'admin_decide_dispute_proposal', { p_proposal_id: p.id, p_approve: approve, p_note: note.trim() });
    setBusy(false);
    setCode('');
    if (rpcError) return setError(disputeErrorText(rpcError.message));
    if (data?.ok === false) return onDone(data.code === 'void' ? 'Nothing changed. The amounts moved since it was sent, so it has to be decided again.' : 'This decision is no longer waiting.');
    onDone(approve ? 'Approved. The buyer and the vendor have been told.' : 'Refused. The case is open for a new decision.');
  };

  return (
    <div className="space-y-3 rounded-xl border border-warning/50 bg-warning/10 p-3" aria-label="Waiting for a second person">
      <p className="text-sm font-extrabold">Waiting for a second person</p>
      <p className="text-sm">
        {DECISION_LABELS[p.outcome]}
        {p.amount_minor ? `: ${formatNairaFromKobo(p.amount_minor)} to the buyer` : ''}. It moves {formatNairaFromKobo(p.moved_minor)}.
      </p>
      <p className="text-sm text-muted-foreground">{p.reason}</p>
      {p.mine ? <p className="text-xs font-semibold">You sent this, so another person has to approve it.</p> : null}
      {may ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" aria-label="Authenticator code" className={`${FILTER_FIELD_CLASS} w-36`} />
            <Button type="button" disabled={busy || code.length !== 6} onClick={() => void decide(true)}>
              Approve
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Why not (5 characters or more)" aria-label="Reason for refusing" className={`${FILTER_FIELD_CLASS} min-w-0 flex-1`} />
            <Button type="button" variant="secondary" disabled={busy || note.trim().length < 5} onClick={() => void decide(false)}>
              Refuse
            </Button>
          </div>
        </div>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  );
}

/** Decide a case on a booking. Each outcome sets the booking, the request, the refund and the payout. */
export function BookingIssueResolution({ row, onDone }: { row: DisputeRow; onDone: (message: string) => void }) {
  const { role } = useAdminStore();
  const [decision, setDecision] = useState<DisputeDecision | null>(null);
  const [amount, setAmount] = useState('');
  const [redo, setRedo] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const entered = nairaToKobo(amount);
  const built = decision ? buildDecisionArgs(row.id, decision, amount, reason, row, redo) : ({ ok: false, error: 'Choose an outcome.' } as const);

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
    const { data, error: rpcError } = await adminRpc<{ status?: string }>(sb, 'admin_resolve_dispute', built.args);
    setBusy(false);
    setAsking(false);
    if (rpcError) {
      setError(disputeErrorText(rpcError.message));
      return;
    }
    onDone(
      data?.status === 'waiting_for_second_person'
        ? 'This moves a large amount, so a second person has to approve it. Nothing has changed yet.'
        : 'Decision saved. The buyer and the vendor have been told.',
    );
  };

  const top = (
    <>
      <DisputeMoney row={row} />
      <DisputeClocks row={row} />
      <DisputeHistory row={row} />
    </>
  );
  if (row.proposal) {
    return (
      <div className="space-y-4">
        {top}
        <WaitingForSecond row={row} onDone={onDone} />
      </div>
    );
  }
  if (!can(role, 'admin_resolve_dispute') || row.not_mine) {
    return (
      <div className="space-y-4">
        {top}
        <Notice tone="info">
          {row.not_mine ? 'You made the first decision and it was appealed, so another person decides now.' : 'Only operations or super admins can decide a case on a booking. You can read it and reply.'}
        </Notice>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {top}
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
              <span className="text-sm font-extrabold">{DECISION_LABELS[d.value]}</span>
              <span className="text-xs text-muted-foreground">{d.tone}</span>
            </label>
          ))}
        </div>
        {decision ? <p className="rounded-xl bg-card-muted/60 px-3 py-2 text-xs text-muted-foreground">{decisionExplainer(decision, row)}</p> : null}
      </fieldset>

      {decision && needsAmount(decision) ? (
        <label className="block text-sm font-medium">
          Amount back to the buyer (₦)
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${FILTER_FIELD_CLASS} mt-1.5`} />
          <span className="mt-1 block text-xs text-muted-foreground">
            {entered && entered > row.left_minor ? (
              <span className="font-semibold text-danger">More than the {formatNairaFromKobo(row.left_minor)} left to refund.</span>
            ) : (
              `Up to ${formatNairaFromKobo(row.left_minor)} can be refunded.`
            )}
          </span>
        </label>
      ) : null}
      {decision === 'redo' ? (
        <label className="block text-sm font-medium">
          New date and time
          <input type="datetime-local" value={redo} onChange={(e) => setRedo(e.target.value)} className={`${FILTER_FIELD_CLASS} mt-1.5`} />
          <span className="mt-1 block text-xs text-muted-foreground">Agree the date with both sides first.</span>
        </label>
      ) : null}

      <div>
        <label htmlFor={`reason-${row.id}`} className="block text-sm font-medium">
          Reason for the decision (both sides can read it, at least 10 characters)
        </label>
        <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-1" aria-label="Reason starters">
          {REASON_STARTERS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setReason((prev) => (prev ? `${prev} ${t}` : t))}
              className="min-h-11 shrink-0 rounded-full border border-border px-3 text-xs font-semibold hover:border-orange-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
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

      {decision ? (
        <ConfirmDialog
          open={asking}
          busy={busy}
          danger={decision !== 'release_to_vendor' && decision !== 'close'}
          title={`${DECISION_LABELS[decision]}?`}
          description={decisionExplainer(decision, row)}
          confirmLabel="Save decision"
          onCancel={() => setAsking(false)}
          onConfirm={() => void submit()}
        >
          <p className="rounded-xl bg-card-muted/60 p-3 text-xs text-muted-foreground">
            Both sides are told and can read your reason. The refund goes to the refund queue, and someone sends it from there. You can open the case again later, but a refund that was sent stays sent.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** A decided case: what was decided, and a way to look again. */
export function DecidedCase({ row, onDone }: { row: DisputeRow; onDone: (message: string) => void }) {
  const { role } = useAdminStore();
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reopen = async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    const { error: rpcError } = await adminRpc(sb, 'admin_reopen_dispute', { p_claim_id: row.id, p_reason: reason.trim() });
    setBusy(false);
    setAsking(false);
    if (rpcError) return setError(disputeErrorText(rpcError.message));
    setReason('');
    onDone('The case is open again. The vendor payout is paused, and both sides have been told.');
  };

  return (
    <div className="space-y-4">
      <Notice tone="success">
        <strong>{DECISION_LABELS[row.decision as DisputeDecision] ?? 'Closed'}</strong>
        {row.decision_amount_minor ? ` · ${formatNairaFromKobo(row.decision_amount_minor)} to the buyer` : ''}
        {row.redo_at ? ` · new date ${when(row.redo_at)}` : ''}
        {row.decision_note ? <span className="mt-1 block">{row.decision_note}</span> : null}
      </Notice>
      <DisputeMoney row={row} />
      <DisputeHistory row={row} />
      {can(role, 'admin_reopen_dispute') ? (
        <div className="space-y-2">
          <label className="block text-sm font-medium">
            Open this case again (reason, at least 10 characters)
            <textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className={`${FILTER_FIELD_CLASS} mt-1.5 py-2 text-sm`} />
          </label>
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <Button type="button" variant="secondary" disabled={reason.trim().length < 10} onClick={() => setAsking(true)}>
            Open again
          </Button>
          <ConfirmDialog
            open={asking}
            busy={busy}
            title="Open this case again?"
            description="The booking goes back to In review and any vendor payout that has not been sent is paused. Refunds already in the queue stay there."
            confirmLabel="Open again"
            onCancel={() => setAsking(false)}
            onConfirm={() => void reopen()}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Close a claim that is not tied to a paused booking. */
export function ClaimResolution({ claimId, onDone }: { claimId: string; onDone: (message: string) => void }) {
  const { role } = useAdminStore();
  const may = role === 'super_admin' || role === 'operations' || role === 'support';
  const [outcome, setOutcome] = useState<(typeof CLAIM_OUTCOMES)[number]['value']>('no_action');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const meta = CLAIM_OUTCOMES.find((o) => o.value === outcome) ?? CLAIM_OUTCOMES[0];

  if (!may) return <Notice tone="info">Your role can read this case but not close it.</Notice>;

  const review = () => {
    if (note.trim().length < 10) return setError('Write a note of at least 10 characters. The buyer can read it.');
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
      p_amount_minor: null,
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
        description={meta.help}
        confirmLabel="Close the case"
        onCancel={() => setAsking(false)}
        onConfirm={() => void submit()}
      />
    </div>
  );
}
