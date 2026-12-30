'use client';

import { RecordPayments } from './payment-links';
import { RecordCode, RecordPeople } from '../record-code';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { disputeErrorText, disputeListSchema, stuckListSchema, type DisputeRow } from '../../lib/booking-disputes';
import { BookingIssueResolution, DecidedCase, DisputeClocks } from '../support/case-resolution';
import { Gate } from '../gate';
import { EmptyState, ErrorState, FilterChips, LoadingRows, Notice, Panel, StatusBadge } from '../admin-ui';

type Filter = 'open' | 'all';

/** Every booking issue with what was paid, refunded and is waiting, and the decision form. */
export function BookingDisputesDesk() {
  const [rows, setRows] = useState<DisputeRow[] | null>(null);
  const [filter, setFilter] = useState<Filter>('open');
  const [notice, setNotice] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [stuck, setStuck] = useState<Array<{ booking_id: string; code: string | null }>>([]);

  const reload = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const [{ data, error }, stuckRes] = await Promise.all([adminRpc(sb, 'admin_list_booking_disputes', { p_status: filter }), adminRpc(sb, 'admin_stuck_disputes')]);
    const stuckRows = stuckListSchema.safeParse(stuckRes.data);
    setStuck(stuckRows.success ? stuckRows.data : []);
    const parsed = disputeListSchema.safeParse(data);
    if (error || !parsed.success) {
      setFailed(true);
      setRows([]);
      return;
    }
    setFailed(false);
    setRows(parsed.data);
  }, [filter]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const openStuck = async (bookingId: string) => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { error } = await adminRpc(sb, 'admin_open_stuck_dispute', { p_booking_id: bookingId, p_reason: 'Opened by staff: the booking had no open case' });
    setNotice(error ? disputeErrorText(error.message) : 'A case is open for this booking. Decide it below.');
    void reload();
  };

  return (
    <Panel
      id="booking-issues"
      title="Booking issues"
      description="Issues reported on a booking. The vendor payout waits until you decide. Every decision needs a reason and is kept on the record."
    >
      <div className="space-y-4">
        <FilterChips
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'open', label: 'Needs a decision' },
            { value: 'all', label: 'All' },
          ]}
        />
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {stuck.length ? (
          <Notice tone="warning">
            <strong>In review with no open case.</strong> These bookings cannot move until they have a case.
            <ul className="mt-2 space-y-2">
              {stuck.map((b) => (
                <li key={b.booking_id} className="flex flex-wrap items-center gap-2">
                  <RecordCode id={b.booking_id} /> <RecordPeople id={b.booking_id} />
                  <Gate rpc="admin_open_stuck_dispute">
                    <Button type="button" variant="secondary" onClick={() => void openStuck(b.booking_id)}>
                      Open a case
                    </Button>
                  </Gate>
                </li>
              ))}
            </ul>
          </Notice>
        ) : null}
        {failed ? (
          <ErrorState message="Could not load the issues." onRetry={() => void reload()} />
        ) : rows === null ? (
          <LoadingRows rows={2} label="Loading issues" />
        ) : rows.length === 0 ? (
          <EmptyState title={filter === 'open' ? 'No issues waiting for a decision' : 'No issues yet'} description="Issues reported on a booking show up here." />
        ) : (
          <ul className="space-y-3">
            {rows.map((row) => {
              const waiting = row.status === 'open' || row.status === 'under_review';
              const Decide = waiting ? BookingIssueResolution : DecidedCase;
              return (
                <li key={row.id} className="rounded-2xl border border-border/70 bg-card p-4 text-sm shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-extrabold">
                      Reported by the {row.opened_by_role ?? 'user'}
                      {row.stage_before ? <span className="font-medium capitalize text-muted-foreground"> · at {row.stage_before.replaceAll('_', ' ')}</span> : null}
                    </p>
                    <StatusBadge tone={waiting ? 'warning' : 'success'}>{waiting ? 'Needs a decision' : 'Decided'}</StatusBadge>
                  </div>
                  <p className="mt-1.5 break-words text-muted-foreground">{row.summary}</p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Paid {formatNairaFromKobo(row.paid_minor)} · refunded {formatNairaFromKobo(row.refunded_minor)} · vendor payout waiting {formatNairaFromKobo(row.frozen_payout_minor)} ·{' '}
                    {new Date(row.created_at).toLocaleString('en-NG')}
                  </p>
                  {waiting ? <div className="mt-2"><DisputeClocks row={row} /></div> : null}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link
                      href={`/bookings/detail/?id=${encodeURIComponent(row.booking_id)}`}
                      className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                    >
                      Open the booking
                    </Link>
                      <RecordCode id={row.booking_id} /> <RecordPeople id={row.booking_id} />
                    <RecordPayments kind="booking" id={row.booking_id} />
                    <Button type="button" variant="secondary" aria-expanded={openId === row.id} onClick={() => setOpenId(openId === row.id ? null : row.id)}>
                      {openId === row.id ? 'Hide' : waiting ? 'Decide' : 'See the decision'}
                    </Button>
                  </div>
                  {openId === row.id ? (
                    <div className="mt-3 rounded-xl border border-border/60 bg-card-muted/40 p-3">
                      <Decide
                        row={row}
                        onDone={(m) => {
                          setNotice(m);
                          setOpenId(null);
                          void reload();
                        }}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Panel>
  );
}
