'use client';

import { RecordPayments } from './payment-links';
import { RecordCode, RecordPeople } from '../record-code';
import { Gate } from '../gate';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { ConfirmDialog, EmptyState, ErrorState, FILTER_FIELD_CLASS, FilterChips, LoadingRows, Notice, PageHeader, StatusBadge } from '../admin-ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import {
  OUTCOME_LABELS,
  REASON_LABELS,
  buildCaseArgs,
  eventLabel,
  outcomeExplainer,
  visitCaseListSchema,
  type CaseOutcome,
  type VisitCase,
} from '../../lib/visit-cases';

function when(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString('en-NG') : 'never';
}

function Person({ label, name, phone, id }: { label: string; name?: string | null; phone?: string | null; id?: string | null }) {
  return (
    <p>
      {label}: <strong>{name ?? 'Unknown'}</strong> <RecordPeople id={id} />
      {phone ? (
        <>
          {' · '}
          <a className="font-semibold underline" href={`tel:${phone}`}>{phone}</a>
        </>
      ) : null}
    </p>
  );
}

function errorText(message: string): string {
  if (message.includes('permission_denied')) return 'Only operations or super admins can decide.';
  if (message.includes('case_not_open')) return 'This case was already decided.';
  if (message.includes('booking_moved_on')) return 'The booking moved on. Refresh the list.';
  if (message.includes('refund_exceeds_payment')) return 'That is more than is left to refund.';
  if (message.includes('no_clear_recommendation')) return 'There is no clear recommendation. Choose a decision yourself.';
  return 'Could not save the decision. Check the details and try again.';
}

function DecisionPanel({ c, onDone }: { c: VisitCase; onDone: (message: string) => void }) {
  const rec = c.recommendation;
  const [manual, setManual] = useState(!(rec?.clear));
  const [outcome, setOutcome] = useState<CaseOutcome>('refund_full');
  const [amount, setAmount] = useState('');
  const [strike, setStrike] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<boolean | null>(null);

  const effectiveFor = (accept: boolean): CaseOutcome => (accept ? (rec?.outcome === 'pay_vendor' ? 'pay_vendor' : 'refund_full') : outcome);
  const review = (accept: boolean) => {
    const built = buildCaseArgs(c, effectiveFor(accept), amount, note, strike);
    if (!built.ok) { setError(built.error); return; }
    setError(null);
    setAsking(accept);
  };

  const run = async (accept: boolean) => {
    const sb = adminBrowserClient();
    if (!sb) { setError('Sign in required.'); return; }
    const effective = effectiveFor(accept);
    const built = buildCaseArgs(c, effective, amount, note, strike);
    if (!built.ok) { setError(built.error); return; }
    setBusy(true);
    setError(null);
    const { error: rpcError } = accept
      ? await adminRpc(sb, 'admin_accept_visit_recommendation', { p_case_id: c.id, p_reason: note.trim(), p_add_strike: strike })
      : await adminRpc(sb, 'admin_resolve_visit_case', built.args);
    setBusy(false);
    setAsking(null);
    if (rpcError) { setError(errorText(rpcError.message)); return; }
    onDone('Decision saved. The buyer and the vendor have been told.');
  };

  const noteField = (
    <label className="block text-xs font-semibold">
      Note for the record (what you checked, who you spoke to)
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={3}
        className={`${FILTER_FIELD_CLASS} mt-1 py-2 text-sm`}
      />
    </label>
  );

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-border/60 bg-card-muted p-3">
      {rec?.clear && !manual ? (
        <>
          <p className="text-sm font-semibold">{rec.summary}</p>
          {noteField}
          {rec.outcome === 'refund_full' ? (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={strike} onChange={(e) => setStrike(e.target.checked)} /> Add a strike to the vendor
            </label>
          ) : null}
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => review(true)}>
              {rec.outcome === 'pay_vendor' ? 'Accept: pay the vendor' : `Accept: refund ${rec.left_words ?? formatNairaFromKobo(rec.left_minor)}`}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setManual(true)}>Decide another way</Button>
          </div>
        </>
      ) : (
        <>
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">Decision</legend>
            {(Object.keys(OUTCOME_LABELS) as CaseOutcome[]).map((o) => (
              <Button key={o} type="button" variant={outcome === o ? 'primary' : 'ghost'} onClick={() => setOutcome(o)}>
                {OUTCOME_LABELS[o]}
              </Button>
            ))}
          </fieldset>
          <p className="text-xs text-muted-foreground">{outcomeExplainer(outcome, c)}</p>
          {outcome === 'refund_partial' ? (
            <label className="block text-xs font-semibold">
              Amount to refund (₦)
              <input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className={`${FILTER_FIELD_CLASS} mt-1 text-sm`}
              />
            </label>
          ) : null}
          {outcome === 'refund_full' || outcome === 'refund_partial' ? (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={strike} onChange={(e) => setStrike(e.target.checked)} /> Add a strike to the vendor
            </label>
          ) : null}
          {noteField}
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => review(false)}>Review and apply</Button>
            {rec?.clear ? <Button type="button" variant="ghost" onClick={() => setManual(false)}>Back to the recommendation</Button> : null}
          </div>
        </>
      )}
      <ConfirmDialog
        open={asking !== null}
        busy={busy}
        title={`${OUTCOME_LABELS[effectiveFor(asking === true)]}?`}
        description={outcomeExplainer(effectiveFor(asking === true), c)}
        confirmLabel="Save decision"
        onCancel={() => setAsking(null)}
        onConfirm={() => void run(asking === true)}
      />
    </div>
  );
}

export function VisitCasesDesk() {
  const [rows, setRows] = useState<VisitCase[] | null>(null);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { data, error } = await adminRpc(sb, 'admin_list_visit_cases', { p_status: filter });
    const parsed = visitCaseListSchema.safeParse(data);
    if (error || !parsed.success) { setFailed(true); setRows([]); return; }
    setFailed(false);
    setRows(parsed.data);
  }, [filter]);

  useEffect(() => { void reload(); }, [reload]);

  return (
    <section className="space-y-4" aria-labelledby="visit-cases">
      <PageHeader eyebrow="Trust and safety" title={<span id="visit-cases">Visits not confirmed</span>} description="An inspection visit nobody confirmed in time. Nothing is cancelled or refunded until you decide. Phone both sides, check the records below, then decide. Every decision needs a note and is kept on the record." />
      <FilterChips label="Show" value={filter} onChange={setFilter} options={[{ value: 'open', label: 'Needs a decision' }, { value: 'all', label: 'All' }]} />
      {notice ? <Notice tone="success">{notice}</Notice> : null}
      {failed ? <ErrorState message="Could not load the cases." onRetry={() => void reload()} /> : null}
      {rows === null ? (
        <LoadingRows rows={2} label="Loading cases" />
      ) : rows.length === 0 && !failed ? (
        <EmptyState title={filter === 'open' ? 'No visits are waiting for a decision' : 'No cases yet'} description="Unconfirmed visits show up here." />
      ) : (
        <ul className="space-y-3">
          {rows.map((c) => {
            const waiting = c.status === 'open';
            return (
              <li key={c.id} className="rounded-2xl border border-border/70 bg-card p-4 text-sm shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-extrabold">{REASON_LABELS[c.reason] ?? c.reason}</p>
                  <StatusBadge tone={waiting ? (c.hours_open >= 24 ? 'danger' : 'warning') : 'success'}>{waiting ? `Waiting ${c.hours_open}h` : 'Decided'}</StatusBadge>
                </div>
                <div className="mt-2 space-y-1 text-muted-foreground">
                  <Person label="Buyer" name={c.buyer_name} phone={c.buyer_phone} id={c.buyer_user_id} />
                  <Person label="Vendor" name={c.vendor_name} phone={c.vendor_phone} id={c.vendor_profile_id} />
                  <RecordCode id={c.booking_id} />
                  <RecordPayments kind="booking" id={c.booking_id} />
                  <p>Visit time: {when(c.visit_at)}</p>
                  <p>
                    Vendor checked in: {c.arrived_at ? `${when(c.arrived_at)}${c.arrival_proof === 'code' ? ' (code matched)' : ' (no code)'}` : 'no'} · Buyer ready: {c.buyer_ready_at ? when(c.buyer_ready_at) : 'no'}
                  </p>
                  {c.recommendation ? (
                    <p>Fee paid {formatNairaFromKobo(c.recommendation.fee_minor)} · refunded {formatNairaFromKobo(c.recommendation.refunded_minor)}</p>
                  ) : null}
                </div>
                {waiting && c.recommendation ? (
                  <ul className="mt-3 grid gap-1 sm:grid-cols-2" aria-label="Rule checks">
                    {c.recommendation.checks.map((k) => (
                      <li key={k.key} className="flex items-center gap-2 text-xs">
                        <span aria-hidden="true" className={k.ok ? 'text-green-600' : 'text-muted-foreground'}>{k.ok ? '✓' : '–'}</span>
                        <span>{k.label}{k.ok ? '' : ' (no)'}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {c.timeline.length > 0 ? (
                  <details className="mt-3 text-xs">
                    <summary className="min-h-11 cursor-pointer py-3 font-semibold">Timeline</summary>
                    <ul className="space-y-1">
                      {c.timeline.map((e, i) => (
                        <li key={`${e.event_key}-${i}`}>{when(e.at)} · {eventLabel(e.event_key)}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {!waiting ? (
                  <p className="mt-2 text-xs">
                    Decision: <strong>{OUTCOME_LABELS[c.decision as CaseOutcome] ?? c.decision ?? 'closed'}</strong>
                    {c.decision_amount_minor ? ` · ${formatNairaFromKobo(c.decision_amount_minor)}` : ''}
                    {c.decision_note ? ` · ${c.decision_note}` : ''}
                    {c.closed_reason === 'moved_on' ? ' · the booking moved on by itself' : ''}
                  </p>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link
                    href={`/bookings/detail/?id=${encodeURIComponent(c.booking_id)}`}
                    className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                  >
                    Open the booking
                  </Link>
                  {waiting ? (
                    <Button type="button" variant="secondary" onClick={() => setOpenId(openId === c.id ? null : c.id)}>
                      {openId === c.id ? 'Close' : 'Review and decide'}
                    </Button>
                  ) : null}
                </div>
                {waiting && openId === c.id ? (
                  <Gate rpc="admin_resolve_visit_case"><DecisionPanel c={c} onDone={(m) => { setNotice(m); setOpenId(null); void reload(); }} /></Gate>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
