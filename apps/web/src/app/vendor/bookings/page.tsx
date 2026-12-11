'use client';

import { Suspense, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { visitWhen } from '@askalert/core';
import { createMoney, formatNaira, parseNairaInput } from '@askalert/payments/browser';
import { EmptyState } from '../../../components/app/empty-state';
import { ListFilterBar, useListFilters } from '../../../components/app/list-filter-bar';
import {
  VENDOR_TABS,
  bookingServiceOptions,
  filterVendorBookings,
  vendorEarnings,
  vendorNextLabel,
  vendorTabCounts,
} from '../../../lib/app/list-filters';
import { authClient } from '../../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../../lib/supabase-browser';
import {
  applyRemoteVendorInspectionEvent,
  markRemoteVendorBookingCompleted,
  scheduleRemoteVendorBooking,
  startRemoteVendorBooking,
} from '../../../lib/vendor/vendor-quotes-remote';
import { useVendorStore } from '../../../lib/vendor/vendor-store';
import type { VendorBooking } from '../../../lib/vendor/types';

function eventId(prefix: string): string {
  return `${prefix}:${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now()}`;
}

function nextLabel(booking: VendorBooking): string | null {
  return booking.visitChangeBy === 'buyer' ? 'Answer a reschedule request' : vendorNextLabel(booking.nextActionKey);
}

function VendorBookingsBody() {
  const { bookings: allBookings, leads, refreshDesk } = useVendorStore();
  const { filters, setFilter, clear } = useListFilters();
  const now = Date.now();
  const bookings = filterVendorBookings(allBookings, filters, now);
  const counts = vendorTabCounts(allBookings, now);
  const earnings = vendorEarnings(allBookings);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkInById, setCheckInById] = useState<Record<string, string>>({});
  const [partsById, setPartsById] = useState<Record<string, string>>({});
  const [labourById, setLabourById] = useState<Record<string, string>>({});
  const acceptedLeads = leads.filter(
    (lead) => lead.status === 'accepted' || lead.activeQuote?.status === 'accepted',
  );

  const run = async (booking: VendorBooking, action: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    setBusyId(booking.id);
    setError(null);
    const result = await action();
    setBusyId(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await refreshDesk?.();
  };

  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
      <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Bookings</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Confirmed jobs land here after checkout. Update schedule, check in, complete, and submit on-site quotes.
      </p>
      {error ? <p className="mt-3 text-sm font-medium text-danger">{error}</p> : null}
      <div className="mt-6 space-y-4">
        {allBookings.length > 0 ? (
          <section aria-label="Earnings" className="grid grid-cols-2 gap-3">
            <div className="rounded-[1.25rem] border border-border/60 bg-card px-4 py-3">
              <p className="text-xs font-semibold text-muted-foreground">Waiting to be paid out</p>
              <p className="mt-1 text-lg font-extrabold">{formatNaira(createMoney(earnings.owedMinor))}</p>
            </div>
            <div className="rounded-[1.25rem] border border-border/60 bg-card px-4 py-3">
              <p className="text-xs font-semibold text-muted-foreground">Paid out</p>
              <p className="mt-1 text-lg font-extrabold">{formatNaira(createMoney(earnings.paidOutMinor))}</p>
            </div>
          </section>
        ) : null}
        {allBookings.length > 0 ? (
          <div role="tablist" aria-label="Booking groups" className="flex gap-2 overflow-x-auto pb-1">
            {[{ value: '', label: 'All' }, ...VENDOR_TABS].map((tab) => {
              const active = filters.tab === tab.value;
              const n = tab.value ? counts[tab.value as keyof typeof counts] : allBookings.length;
              return (
                <button
                  key={tab.value || 'all'}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter('tab', tab.value)}
                  className={
                    'min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold ' +
                    (active ? 'border-orange-400/40 bg-orange-500 text-navy-900' : 'border-border bg-card text-foreground')
                  }
                >
                  {tab.label} ({n})
                </button>
              );
            })}
          </div>
        ) : null}
        {allBookings.length > 0 ? (
          <ListFilterBar
            filters={filters}
            onChange={setFilter}
            onClear={clear}
            serviceOptions={bookingServiceOptions(allBookings)}
            statusOptions={[]}
            searchLabel="Job or buyer request"
            resultCount={bookings.length}
            totalCount={allBookings.length}
          />
        ) : null}
        {allBookings.length > 0 && bookings.length === 0 ? (
          <EmptyState
            title="No bookings match"
            description="Try another service or status, or clear the filters."
            action={<Button type="button" variant="secondary" onClick={clear}>Clear filters</Button>}
          />
        ) : null}
        {allBookings.length === 0 && acceptedLeads.length === 0 ? (
          <EmptyState
            title="No bookings yet"
            description="When a buyer accepts your quote and checks out, the job will show up here."
            action={<Button href="/vendor/quotes/">Open Quotes & Deals</Button>}
          />
        ) : (
          <>
            {acceptedLeads.length > 0 ? (
              <section className="space-y-2">
                <h2 className="text-sm font-extrabold">Accepted quotes</h2>
                <ul className="space-y-3">
                  {acceptedLeads.map((lead) => (
                    <li
                      key={lead.id}
                      className="rounded-[1.25rem] border border-border/60 bg-card px-4 py-3"
                    >
                      <p className="font-extrabold">{lead.title}</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {lead.activeQuote
                          ? formatNaira(createMoney(lead.activeQuote.amountMinor))
                          : formatNaira(createMoney(lead.budgetMinor))}{' '}
                        · awaiting booking
                      </p>
                      <Button
                        href={`/vendor/leads/?lead=${encodeURIComponent(lead.id)}`}
                        variant="ghost"
                        className="mt-2 min-h-11"
                      >
                        Open lead
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {bookings.length > 0 ? (
              <section className="space-y-2">
                <h2 className="text-sm font-extrabold">Confirmed bookings</h2>
                <ul className="space-y-3">
                  {bookings.map((booking) => (
                    <li
                      key={booking.id}
                      className="rounded-[1.25rem] border border-border/60 bg-card px-4 py-3"
                    >
                      <p className="font-extrabold">{booking.title}</p>
                      {nextLabel(booking) ? (
                        <p className="mt-1 inline-flex min-h-8 items-center rounded-full bg-orange-500/15 px-3 text-xs font-bold text-orange-text">
                          {booking.visitChangeBy === 'buyer' ? 'Reschedule request waiting for you' : 'Next: ' + nextLabel(booking)}
                        </p>
                      ) : null}
                      {booking.visitAt ? (
                        <p className="mt-1 text-sm font-semibold">Visit: {visitWhen(booking.visitAt)}</p>
                      ) : null}
                      <p className="mt-1 text-sm text-muted-foreground">
                        {formatNaira(createMoney(booking.amountMinor))} ·{' '}
                        {new Date(booking.when).toLocaleString('en-NG')} ·{' '}
                        {(booking.rawStatus ?? booking.status).replaceAll('_', ' ')}
                        {booking.kind === 'inspection' ? ' · inspection' : ''}
                      </p>

                      {webSupabaseEnabled() ? (
                        <Button
                          href={'/vendor/bookings/detail/?id=' + encodeURIComponent(booking.leadId)}
                          variant="secondary"
                          className="mt-3 min-h-11 w-full"
                        >
                          Open booking
                        </Button>
                      ) : null}

                      {webSupabaseEnabled() && booking.kind !== 'inspection' && booking.status !== 'done' ? (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {!booking.scheduledAt ? (
                            <Button
                              className="min-h-11"
                              loading={busyId === booking.id}
                              onClick={() => {
                                const client = authClient();
                                if (!client) return;
                                const when = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
                                void run(booking, () =>
                                  scheduleRemoteVendorBooking(client, booking.id, when, 'Earliest slot'),
                                );
                              }}
                            >
                              Schedule visit
                            </Button>
                          ) : null}
                          {booking.status === 'paid' && !booking.startedAt ? (
                            <Button
                              className="min-h-11"
                              loading={busyId === booking.id}
                              onClick={() => {
                                const client = authClient();
                                if (!client) return;
                                void run(booking, () => startRemoteVendorBooking(client, booking.id));
                              }}
                            >
                              Start job
                            </Button>
                          ) : null}
                          {booking.status === 'paid' ? (
                            <Button
                              className="min-h-11"
                              loading={busyId === booking.id}
                              onClick={() => {
                                const client = authClient();
                                if (!client) return;
                                void run(booking, () =>
                                  markRemoteVendorBookingCompleted(client, booking.id),
                                );
                              }}
                            >
                              Mark completed
                            </Button>
                          ) : null}
                        </div>
                      ) : null}

                      {webSupabaseEnabled() && booking.kind === 'inspection' ? (
                        <div className="mt-3 space-y-2">
                          {booking.rawStatus === 'FEE_PAID' ? (
                            <>
                              <Input
                                label="Buyer check-in code"
                                inputMode="numeric"
                                maxLength={4}
                                value={checkInById[booking.id] ?? ''}
                                onChange={(event) =>
                                  setCheckInById((prev) => ({
                                    ...prev,
                                    [booking.id]: event.target.value.replace(/\D/g, '').slice(0, 4),
                                  }))
                                }
                              />
                              <Button
                                className="min-h-11 w-full"
                                loading={busyId === booking.id}
                                onClick={() => {
                                  const client = authClient();
                                  if (!client) return;
                                  void run(booking, async () => {
                                    const result = await applyRemoteVendorInspectionEvent(
                                      client,
                                      booking.id,
                                      'arrive',
                                      eventId('arrive'),
                                      { code: checkInById[booking.id] ?? '' },
                                    );
                                    return result.ok ? { ok: true } : result;
                                  });
                                }}
                              >
                                Confirm arrival
                              </Button>
                            </>
                          ) : null}
                          {booking.rawStatus === 'ARRIVED' ? (
                            <>
                              <Input
                                label="Parts (naira)"
                                value={partsById[booking.id] ?? '20000'}
                                onChange={(event) =>
                                  setPartsById((prev) => ({ ...prev, [booking.id]: event.target.value }))
                                }
                              />
                              <Input
                                label="Labour (naira)"
                                value={labourById[booking.id] ?? '25000'}
                                onChange={(event) =>
                                  setLabourById((prev) => ({ ...prev, [booking.id]: event.target.value }))
                                }
                              />
                              <Button
                                className="min-h-11 w-full"
                                loading={busyId === booking.id}
                                onClick={() => {
                                  const client = authClient();
                                  if (!client) return;
                                  const parts = parseNairaInput(partsById[booking.id] ?? '20000') ?? 0;
                                  const labour = parseNairaInput(labourById[booking.id] ?? '25000') ?? 0;
                                  void run(booking, async () => {
                                    const result = await applyRemoteVendorInspectionEvent(
                                      client,
                                      booking.id,
                                      'submit_quote',
                                      eventId('quote'),
                                      {
                                        partsMinor: parts,
                                        labourMinor: labour,
                                        otherMinor: 0,
                                        warrantyDays: 7,
                                        at: new Date().toISOString(),
                                      },
                                    );
                                    return result.ok ? { ok: true } : result;
                                  });
                                }}
                              >
                                Submit on-site quote
                              </Button>
                            </>
                          ) : null}
                          {booking.rawStatus === 'JOB_PAID' ? (
                            <Button
                              className="min-h-11 w-full"
                              loading={busyId === booking.id}
                              onClick={() => {
                                const client = authClient();
                                if (!client) return;
                                void run(booking, async () => {
                                  const result = await applyRemoteVendorInspectionEvent(
                                    client,
                                    booking.id,
                                    'start',
                                    eventId('start'),
                                  );
                                  return result.ok ? { ok: true } : result;
                                });
                              }}
                            >
                              Start job
                            </Button>
                          ) : null}
                          {booking.rawStatus === 'IN_PROGRESS' ? (
                            <Button
                              className="min-h-11 w-full"
                              loading={busyId === booking.id}
                              onClick={() => {
                                const client = authClient();
                                if (!client) return;
                                void run(booking, async () => {
                                  const result = await applyRemoteVendorInspectionEvent(
                                    client,
                                    booking.id,
                                    'complete',
                                    eventId('complete'),
                                  );
                                  return result.ok ? { ok: true } : result;
                                });
                              }}
                            >
                              Mark inspection job done
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

export default function VendorBookingsPage() {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
      <VendorBookingsBody />
    </Suspense>
  );
}
