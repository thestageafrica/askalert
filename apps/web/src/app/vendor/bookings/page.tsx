'use client';

import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { createMoney, formatNaira, parseNairaInput } from '@askalert/payments/browser';
import { EmptyState } from '../../../components/app/empty-state';
import { BookingPanel } from '../../../components/booking/booking-panel';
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

export default function VendorBookingsPage() {
  const { bookings, leads, refreshDesk } = useVendorStore();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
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
        {bookings.length === 0 && acceptedLeads.length === 0 ? (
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
                      <p className="mt-1 text-sm text-muted-foreground">
                        {formatNaira(createMoney(booking.amountMinor))} ·{' '}
                        {new Date(booking.when).toLocaleString('en-NG')} ·{' '}
                        {(booking.rawStatus ?? booking.status).replaceAll('_', ' ')}
                        {booking.kind === 'inspection' ? ' · inspection' : ''}
                      </p>

                      {webSupabaseEnabled() ? (
                        <Button
                          type="button"
                          variant="secondary"
                          className="mt-3 min-h-11 w-full"
                          onClick={() => setOpenId(openId === booking.id ? null : booking.id)}
                        >
                          {openId === booking.id ? 'Hide booking steps' : 'Open booking steps'}
                        </Button>
                      ) : null}
                      {openId === booking.id ? (
                        <div className="mt-3">
                          <BookingPanel requestId={booking.leadId} />
                        </div>
                      ) : null}

                      {openId !== booking.id && webSupabaseEnabled() && booking.kind !== 'inspection' && booking.status !== 'done' ? (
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

                      {openId !== booking.id && webSupabaseEnabled() && booking.kind === 'inspection' ? (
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
