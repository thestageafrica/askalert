'use client';

import { RecordPeople } from '../record-code';
import { Gate } from '../gate';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { paymentHref } from '../../lib/payment-links';
import type { AdminRpcClient } from '@askalert/db';
import { Button, Input } from '@askalert/ui';
import { fetchAdminBooking, reviewNoShow, stageText, type AdminBookingDetail } from '../../lib/bookings-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { formatNairaFromKobo } from '../../lib/format-naira';
import {
  ActionGroup,
  ConfirmDialog,
  DetailLayout,
  EmptyState,
  ErrorState,
  KeyFacts,
  ListRow,
  LoadingRows,
  Notice,
  PageHeader,
  Panel,
  StatusBadge,
  Timeline,
} from '../admin-ui';

const money = (n: number | null | undefined) => (n == null ? '—' : formatNairaFromKobo(n));
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-NG') : '—');

type Decision = 'confirm' | 'refund_buyer';

export function BookingDetail() {
  const id = useSearchParams().get('id') ?? '';
  const [detail, setDetail] = useState<AdminBookingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger' | 'warning'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<Decision | null>(null);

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

  function ask(decision: Decision) {
    if (!note.trim()) {
      setNotice({ tone: 'warning', text: 'Add a reason first. It goes in the audit log.' });
      return;
    }
    setNotice(null);
    setAsking(decision);
  }

  async function decide(decision: Decision) {
    const c = adminBrowserClient() as unknown as AdminRpcClient | null;
    if (!c) return;
    setBusy(true);
    const result = await reviewNoShow(c, id, decision, note.trim());
    setBusy(false);
    setAsking(null);
    setNotice(result.ok ? { tone: 'success', text: 'Decision recorded.' } : { tone: 'danger', text: result.error });
    if (result.ok) {
      setNote('');
      void load();
    }
  }

  if (error) {
    return (
      <div className="space-y-4">
        <ErrorState message={error} onRetry={() => void load()} />
        <Button href="/bookings/" variant="secondary">
          Back to bookings
        </Button>
      </div>
    );
  }
  if (!detail) return <LoadingRows rows={4} label="Loading booking" />;
  const b = detail.booking;
  const frozen = detail.payouts.some((p) => p.frozen);

  const header = (
    <PageHeader
      hero
      back={{ href: '/bookings/', label: 'Back to bookings' }}
      eyebrow="Booking"
      title={stageText(b.current_stage)}
      description={<span className="flex flex-col font-mono text-xs">{b.id}<RecordPeople id={b.id} className="text-surface/80" /></span>}
      badges={
        <>
          <StatusBadge status={b.current_stage}>{stageText(b.current_stage)}</StatusBadge>
          {b.disputed && b.current_stage !== 'disputed' ? <StatusBadge tone="danger">Disputed</StatusBadge> : null}
          {frozen ? <StatusBadge status="frozen">Payouts frozen</StatusBadge> : null}
          {b.noshow_outcome ? <StatusBadge tone="warning">{stageText(String(b.noshow_outcome))}</StatusBadge> : null}
        </>
      }
    >
      <KeyFacts
        onDark
        columns={4}
        items={[
          { label: 'Total', value: money(b.total_minor) },
          { label: 'Visit', value: when(b.visit_scheduled_at) },
          { label: 'Created', value: when(b.created_at) },
          { label: 'State version', value: String(b.state_version ?? '—') },
        ]}
      />
    </PageHeader>
  );

  const main = (
    <>
      <Panel id="visit" title="Visit">
        <KeyFacts
          columns={3}
          items={[
            { label: 'Scheduled', value: when(b.visit_scheduled_at) },
            { label: 'Changes', value: String(b.visit_change_count ?? 0) },
            { label: 'Buyer ready', value: when(b.buyer_ready_at as string | null | undefined) },
            { label: 'Vendor checked in', value: when(b.arrived_at as string | null | undefined) },
            { label: 'Outcome', value: b.noshow_outcome ? stageText(String(b.noshow_outcome)) : 'None' },
            { label: 'Review open until', value: when(b.noshow_review_until as string | null | undefined) },
          ]}
        />
      </Panel>

      <Panel id="timeline" title="Timeline">
        <Timeline
          empty="No events yet."
          items={detail.timeline.map((e, i) => ({
            key: `${e.event_key}-${i}`,
            title: stageText(e.event_key),
            meta: when(e.at),
            detail: `${e.actor_role}${e.amount_minor != null ? ` · ${money(e.amount_minor)}` : ''}`,
          }))}
        />
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel id="payments" title="Payments">
          {detail.payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <ul className="space-y-2">
              {detail.payments.map((p) => (
                <ListRow key={p.id} title={<Link href={paymentHref(p.id)} className="inline-flex min-h-11 items-center underline">{`${stageText(p.purpose)} · ${money(p.amount_minor)}`}</Link>} subtitle={when(p.at)} badge={<StatusBadge status={p.status} />} />
              ))}
            </ul>
          )}
        </Panel>
        <Panel id="payouts" title="Payouts">
          {detail.payouts.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <ul className="space-y-2">
              {detail.payouts.map((p) => (
                <ListRow
                  key={p.id}
                  title={`${stageText(p.stage ?? 'payout')} · ${money(p.amount_minor)}`}
                  subtitle={p.eligible_at ? `Due ${when(p.eligible_at)}` : undefined}
                  badge={
                    <span className="flex flex-wrap justify-end gap-1">
                      <StatusBadge status={p.status} />
                      {p.frozen ? <StatusBadge status="frozen">Frozen</StatusBadge> : null}
                    </span>
                  }
                />
              ))}
            </ul>
          )}
        </Panel>
        <Panel id="refunds" title="Refunds">
          {detail.refunds.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <ul className="space-y-2">
              {detail.refunds.map((r) => (
                <ListRow
                  key={r.id}
                  title={money(r.amount_minor)}
                  subtitle={`${r.reason_code ? `${stageText(r.reason_code)} · ` : ''}${when(r.at)}`}
                  badge={<StatusBadge status={r.status} />}
                />
              ))}
            </ul>
          )}
        </Panel>
        <Panel id="ledger" title="Ledger">
          {detail.ledger.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <ul className="space-y-2">
              {detail.ledger.map((l, i) => (
                <ListRow
                  key={`${l.account}-${i}`}
                  title={`${stageText(l.account)} · ${money(l.amount_minor)}`}
                  subtitle={when(l.at)}
                  badge={<StatusBadge tone={l.direction === 'credit' ? 'success' : 'info'}>{stageText(l.direction)}</StatusBadge>}
                />
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );

  const aside = (
    <Panel id="decision" title="Missed-visit decision" tone={b.noshow_outcome ? 'warning' : 'neutral'}>
      {b.noshow_outcome ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            The system recorded <strong className="text-foreground">{stageText(String(b.noshow_outcome))}</strong>. Confirm it, or refund the buyer.
          </p>
          <Input
            label="Reason for your decision"
            hint="Required. It is saved in the audit log."
            value={note}
            maxLength={200}
            onChange={(event) => setNote(event.target.value)}
          />
          {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
          <ActionGroup title="Decide">
            <Gate rpc="admin_review_noshow"><Button type="button" variant="secondary" disabled={busy} onClick={() => ask('confirm')}>
              Confirm the outcome
            </Button></Gate>
            <Gate rpc="admin_review_noshow"><Button type="button" disabled={busy} onClick={() => ask('refund_buyer')}>
              Refund the buyer
            </Button></Gate>
          </ActionGroup>
        </div>
      ) : (
        <EmptyState title="Nothing to decide" description="This booking has no missed-visit outcome to review." />
      )}
      <ConfirmDialog
        open={asking !== null}
        busy={busy}
        danger={asking === 'refund_buyer'}
        title={asking === 'refund_buyer' ? 'Refund the buyer?' : 'Confirm the outcome?'}
        description={
          asking === 'refund_buyer'
            ? 'The buyer is refunded for this booking. This is recorded in the audit log and cannot be undone here.'
            : 'The recorded outcome stands. This is recorded in the audit log.'
        }
        confirmLabel={asking === 'refund_buyer' ? 'Refund the buyer' : 'Confirm outcome'}
        onCancel={() => setAsking(null)}
        onConfirm={() => asking && void decide(asking)}
      />
    </Panel>
  );

  return <DetailLayout header={header} main={main} aside={aside} />;
}
