'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { AdminRpcClient } from '@askalert/db';
import { Button, Input } from '@askalert/ui';
import { fetchAdminBooking, reviewNoShow, stageText, type AdminBookingDetail } from '../../lib/bookings-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { formatNairaFromKobo } from '../../lib/format-naira';

const money = (n: number | null | undefined) => (n == null ? '—' : formatNairaFromKobo(n));
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-NG') : '—');

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-2xl border border-border bg-card p-4">
      <h2 className="text-sm font-extrabold">{title}</h2>
      {children}
    </section>
  );
}

export function BookingDetail() {
  const id = useSearchParams().get('id') ?? '';
  const [detail, setDetail] = useState<AdminBookingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const client = () => adminBrowserClient() as unknown as AdminRpcClient | null;

  const load = useCallback(async () => {
    const c = adminBrowserClient() as unknown as AdminRpcClient | null;
    if (!c || !id) {
      setError('This booking could not be found.');
      return;
    }
    const result = await fetchAdminBooking(c, id);
    if (!result.ok) setError(result.error);
    else {
      setError(null);
      setDetail(result.detail);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(decision: 'confirm' | 'refund_buyer') {
    const c = client();
    if (!c) return;
    if (!note.trim()) {
      setNotice('Add a reason first. It goes in the audit log.');
      return;
    }
    setBusy(true);
    const result = await reviewNoShow(c, id, decision, note.trim());
    setBusy(false);
    setNotice(result.ok ? 'Decision recorded.' : result.error);
    if (result.ok) {
      setNote('');
      void load();
    }
  }

  if (error) return <p className="text-sm text-danger">{error}</p>;
  if (!detail) return <div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />;
  const b = detail.booking;

  return (
    <div className="space-y-4">
      <Link href="/bookings/" className="inline-flex min-h-11 items-center text-sm font-semibold text-orange-text">
        Back to bookings
      </Link>
      <header>
        <h1 className="text-2xl font-extrabold tracking-tight">{stageText(b.current_stage)}</h1>
        <p className="mt-1 font-mono text-xs text-muted-foreground">
          {b.id} · state {String(b.state_version ?? '')} · {money(b.total_minor)}
        </p>
      </header>

      <Section title="Visit">
        <dl className="grid gap-1 text-sm sm:grid-cols-2">
          <div>Scheduled: {when(b.visit_scheduled_at)}</div>
          <div>Changes: {String(b.visit_change_count ?? 0)}</div>
          <div>Buyer ready: {when(b.buyer_ready_at as string | null | undefined)}</div>
          <div>Vendor checked in: {when(b.arrived_at as string | null | undefined)}</div>
          <div>Outcome: {b.noshow_outcome ? stageText(String(b.noshow_outcome)) : 'None'}</div>
          <div>Review open until: {when(b.noshow_review_until as string | null | undefined)}</div>
        </dl>
        {b.noshow_outcome ? (
          <div className="space-y-2 border-t border-border pt-3">
            <Input
              label="Reason for your decision"
              hint="Required. It is saved in the audit log."
              value={note}
              maxLength={200}
              onChange={(event) => setNote(event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => void decide('confirm')}>
                Confirm the outcome
              </Button>
              <Button type="button" className="min-h-11" disabled={busy} onClick={() => void decide('refund_buyer')}>
                Refund the buyer
              </Button>
            </div>
            {notice ? <p className="text-sm text-muted-foreground" role="status">{notice}</p> : null}
          </div>
        ) : null}
      </Section>

      <Section title="Timeline">
        <ul className="space-y-1 text-sm">
          {detail.timeline.map((e, i) => (
            <li key={`${e.event_key}-${i}`} className="flex flex-wrap justify-between gap-2">
              <span>{stageText(e.event_key)} <span className="text-muted-foreground">({e.actor_role})</span>{e.amount_minor != null ? ` · ${money(e.amount_minor)}` : ''}</span>
              <span className="text-xs text-muted-foreground">{when(e.at)}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Payments">
        {detail.payments.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
          <ul className="space-y-1 text-sm">
            {detail.payments.map((p) => <li key={p.id}>{stageText(p.purpose)} · {money(p.amount_minor)} · {p.status} · {when(p.at)}</li>)}
          </ul>
        )}
      </Section>

      <Section title="Payouts">
        {detail.payouts.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
          <ul className="space-y-1 text-sm">
            {detail.payouts.map((p) => <li key={p.id}>{stageText(p.stage ?? 'payout')} · {money(p.amount_minor)} · {p.status}{p.frozen ? ' · frozen' : ''}{p.eligible_at ? ` · due ${when(p.eligible_at)}` : ''}</li>)}
          </ul>
        )}
      </Section>

      <Section title="Refunds">
        {detail.refunds.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
          <ul className="space-y-1 text-sm">
            {detail.refunds.map((r) => <li key={r.id}>{money(r.amount_minor)} · {r.status}{r.reason_code ? ` · ${stageText(r.reason_code)}` : ''} · {when(r.at)}</li>)}
          </ul>
        )}
      </Section>

      <Section title="Ledger">
        {detail.ledger.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
          <ul className="space-y-1 text-sm">
            {detail.ledger.map((l, i) => <li key={`${l.account}-${i}`}>{l.direction} · {l.account} · {money(l.amount_minor)} · {when(l.at)}</li>)}
          </ul>
        )}
      </Section>
    </div>
  );
}
