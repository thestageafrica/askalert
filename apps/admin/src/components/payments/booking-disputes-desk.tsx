'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import {
  DECISION_LABELS,
  buildDecisionArgs,
  decisionExplainer,
  disputeListSchema,
  type DisputeDecision,
  type DisputeRow,
} from '../../lib/booking-disputes';

function DecisionForm({ row, onDone }: { row: DisputeRow; onDone: (message: string) => void }) {
  const [decision, setDecision] = useState<DisputeDecision>('release_to_vendor');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const built = buildDecisionArgs(row.id, decision, amount, reason, row);
    if (!built.ok) { setError(built.error); return; }
    if (!window.confirm(`${DECISION_LABELS[decision]}? ${decisionExplainer(decision, row)}`)) return;
    const sb = adminBrowserClient();
    if (!sb) { setError('Sign in required.'); return; }
    setBusy(true);
    setError(null);
    const { error: rpcError } = await adminRpc(sb, 'admin_resolve_booking_dispute', built.args);
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message.includes('permission_denied') ? 'Only operations or super admins can decide.' : 'Could not save the decision. Check the amounts and try again.');
      return;
    }
    onDone('Decision saved. The buyer and the vendor have been told.');
  };

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-border/60 bg-card-muted p-3">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Decision</legend>
        {(Object.keys(DECISION_LABELS) as DisputeDecision[]).map((d) => (
          <Button key={d} type="button" className="min-h-11" variant={decision === d ? 'primary' : 'ghost'} onClick={() => setDecision(d)}>
            {DECISION_LABELS[d]}
          </Button>
        ))}
      </fieldset>
      <p className="text-xs text-muted-foreground">{decisionExplainer(decision, row)}</p>
      {decision === 'refund_partial' ? (
        <label className="block text-xs font-semibold">
          Amount to refund (₦)
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm"
          />
        </label>
      ) : null}
      <label className="block text-xs font-semibold">
        Reason for the decision (kept on the record)
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
        />
      </label>
      {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
      <Button type="button" className="min-h-11" loading={busy} onClick={() => void submit()}>
        Save decision
      </Button>
    </div>
  );
}

export function BookingDisputesDesk() {
  const [rows, setRows] = useState<DisputeRow[] | null>(null);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [notice, setNotice] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { data, error } = await adminRpc(sb, 'admin_list_booking_disputes', { p_status: filter });
    const parsed = disputeListSchema.safeParse(data);
    if (error || !parsed.success) { setFailed(true); setRows([]); return; }
    setFailed(false);
    setRows(parsed.data);
  }, [filter]);

  useEffect(() => { void reload(); }, [reload]);

  return (
    <section className="space-y-4" aria-labelledby="booking-issues">
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6">
        <h2 id="booking-issues" className="text-2xl font-extrabold tracking-tight">Booking issues</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Issues reported on a booking. The vendor payout waits until you decide. Every decision needs a reason and is kept on the record.
        </p>
      </header>
      <div className="flex flex-wrap gap-2">
        {(['open', 'all'] as const).map((f) => (
          <Button key={f} type="button" className="min-h-11" variant={filter === f ? 'primary' : 'ghost'} onClick={() => setFilter(f)}>
            {f === 'open' ? 'Needs a decision' : 'All'}
          </Button>
        ))}
      </div>
      {notice ? <p className="text-sm text-muted-foreground" role="status">{notice}</p> : null}
      {failed ? <p className="text-sm text-destructive" role="alert">Could not load the issues. Try again.</p> : null}
      {rows === null ? (
        <div className="h-24 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />
      ) : rows.length === 0 && !failed ? (
        <p className="text-sm text-muted-foreground">{filter === 'open' ? 'No issues waiting for a decision.' : 'No issues yet.'}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const waiting = row.status === 'open' || row.status === 'under_review';
            return (
              <li key={row.id} className="rounded-xl border border-border bg-card p-4 text-sm">
                <p className="font-semibold">
                  Reported by the {row.opened_by_role ?? 'user'} · {waiting ? 'needs a decision' : 'decided'}
                  {row.stage_before ? ` · at ${row.stage_before.replaceAll('_', ' ')}` : ''}
                </p>
                <p className="mt-1 text-muted-foreground">{row.summary}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  Paid {formatNairaFromKobo(row.paid_minor)} · refunded {formatNairaFromKobo(row.refunded_minor)} · vendor payout waiting {formatNairaFromKobo(row.frozen_payout_minor)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString('en-NG')}</p>
                {!waiting ? (
                  <p className="mt-2 text-xs">
                    Decision: <strong>{DECISION_LABELS[row.decision as DisputeDecision] ?? row.decision}</strong>
                    {row.decision_amount_minor ? ` · ${formatNairaFromKobo(row.decision_amount_minor)}` : ''}
                    {row.decision_note ? ` · ${row.decision_note}` : ''}
                  </p>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link
                    href={`/bookings/detail/?id=${encodeURIComponent(row.booking_id)}`}
                    className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-semibold"
                  >
                    Open the booking
                  </Link>
                  {waiting ? (
                    <Button type="button" className="min-h-11" variant="secondary" onClick={() => setOpenId(openId === row.id ? null : row.id)}>
                      {openId === row.id ? 'Close' : 'Decide'}
                    </Button>
                  ) : null}
                </div>
                {waiting && openId === row.id ? (
                  <DecisionForm row={row} onDone={(m) => { setNotice(m); setOpenId(null); void reload(); }} />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
