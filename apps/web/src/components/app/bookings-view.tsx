'use client';

import Link from 'next/link';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { useMockStore } from '../../lib/app/mock-store';
import { requestHref } from '../../lib/app/static-nav';
import type { AppBooking, AppRequest } from '../../lib/app/types';

const BOOKING_TIMELINE: Array<{ id: string; label: string }> = [
  { id: 'pending', label: 'Pending' },
  { id: 'paid', label: 'Paid' },
  { id: 'started', label: 'Started' },
  { id: 'completed', label: 'Completed' },
];

function timelineIndex(status: string): number {
  return BOOKING_TIMELINE.findIndex((step) => step.id === status);
}

function statusColor(status: string): string {
  switch (status) {
    case 'completed': return 'text-green-700 dark:text-green-400 bg-green-500/15';
    case 'paid': return 'text-orange-800 bg-orange-500/15';
    case 'started': return 'text-orange-800 bg-orange-500/20';
    default: return 'text-muted-foreground bg-card-muted';
  }
}

function BookingTimeline({ status }: { status: string }) {
  const active = timelineIndex(status);
  return (
    <ol className="mt-3 grid grid-cols-4 gap-1">
      {BOOKING_TIMELINE.map((step, i) => {
        const done = i <= active;
        const current = i === active;
        return (
          <li key={step.id} className="text-center">
            <div
              className={cn(
                'mx-auto mb-1.5 h-1 rounded-full transition',
                done ? 'bg-orange-500' : 'bg-border',
                current && 'shadow-[0_0_8px_var(--glow-orange)]',
              )}
            />
            <p className={cn('text-[10px] font-semibold leading-tight', done ? 'text-foreground' : 'text-muted-foreground')}>
              {step.label}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

function BookingCard({ request }: { request: AppRequest }) {
  const booking = request.booking!;
  const needsConfirm =
    (booking.status === 'paid' || booking.status === 'completed') && !booking.buyerConfirmedAt;

  return (
    <article className="overflow-hidden rounded-[1.5rem] border border-border/60 bg-card shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)] transition hover:-translate-y-0.5">
      <Link href={requestHref(request.id)} className="block p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-orange-text">
              {request.categoryName}
            </p>
            <p className="mt-0.5 text-sm font-extrabold text-foreground truncate">{booking.vendorName}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {formatNaira(createMoney(booking.totalMinor))}
              {booking.slotLabel ? ` · ${booking.slotLabel}` : ''}
            </p>
          </div>
          <span
            className={cn(
              'shrink-0 rounded-full px-3 py-1 text-xs font-bold capitalize',
              statusColor(booking.status),
            )}
          >
            {booking.status.replace(/_/g, ' ')}
          </span>
        </div>

        <BookingTimeline status={booking.status} />

        {booking.scheduledAt ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Scheduled:{' '}
            {new Date(booking.scheduledAt).toLocaleString('en-NG', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </p>
        ) : null}
      </Link>

      {needsConfirm ? (
        <div className="border-t border-border/60 px-4 py-3">
          <Link
            href={requestHref(request.id)}
            className="flex min-h-10 w-full items-center justify-center rounded-2xl bg-green-500 text-sm font-bold text-white transition hover:bg-green-600"
          >
            Confirm job done
          </Link>
        </div>
      ) : null}
    </article>
  );
}

function InspectionCard({ request }: { request: AppRequest }) {
  const ib = request.inspectionBooking!;
  return (
    <article className="overflow-hidden rounded-[1.5rem] border border-border/60 bg-card shadow-sm transition hover:-translate-y-0.5">
      <Link href={requestHref(request.id)} className="block p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-orange-text">
              Inspection · {request.categoryName}
            </p>
            <p className="mt-0.5 text-sm font-extrabold text-foreground">{request.title}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Fee: {formatNaira(createMoney(ib.feeMinor))}
              {ib.feePaidAt ? ' · Paid' : ' · Not yet paid'}
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-card-muted px-3 py-1 text-xs font-semibold capitalize text-muted-foreground">
            {ib.state.replace(/_/g, ' ')}
          </span>
        </div>
        {ib.scheduledAt ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Slot:{' '}
            {new Date(ib.scheduledAt).toLocaleString('en-NG', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </p>
        ) : null}
        {ib.checkInCode ? (
          <p className="mt-2 font-mono text-xs font-bold text-foreground">
            Check-in: {ib.checkInCode}
          </p>
        ) : null}
      </Link>
    </article>
  );
}

export function BookingsView() {
  const { requests } = useMockStore();

  const withBookings = requests.filter((r) => r.booking);
  const withInspections = requests.filter((r) => r.inspectionBooking && !r.booking);

  const all = [...withBookings, ...withInspections];
  const active = all.filter((r) => {
    if (r.booking) {
      return r.booking.status !== 'completed' || !r.booking.buyerConfirmedAt;
    }
    return true;
  });
  const done = all.filter((r) => {
    if (r.booking) return r.booking.status === 'completed' && Boolean(r.booking.buyerConfirmedAt);
    return false;
  });

  return (
    <div>
      <div className="lg:hidden">
        <AppHeader title="Bookings" subtitle="Your confirmed vendors and scheduled visits." />
      </div>
      <div className="hidden px-0 pb-4 pt-2 lg:block">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-text">Your work</p>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-foreground">Bookings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Confirmed vendors and inspections.</p>
      </div>

      <div className="space-y-6 pt-2 lg:px-0">
        {all.length === 0 ? (
          <div className="rounded-[1.5rem] border border-dashed border-border bg-card p-8 text-center">
            <p className="text-2xl" aria-hidden>📋</p>
            <p className="mt-3 text-sm font-semibold text-foreground">No bookings yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Once you accept a quote your booking will appear here.
            </p>
            <Button href="/app/" className="mt-5">
              Start an ask
            </Button>
          </div>
        ) : null}

        {active.length > 0 ? (
          <section aria-labelledby="active-bookings-heading">
            <h2 id="active-bookings-heading" className="mb-3 text-sm font-bold text-foreground">
              Active
            </h2>
            <div className="space-y-3">
              {active.map((r) =>
                r.booking ? (
                  <BookingCard key={r.id} request={r} />
                ) : (
                  <InspectionCard key={r.id} request={r} />
                ),
              )}
            </div>
          </section>
        ) : null}

        {done.length > 0 ? (
          <section aria-labelledby="past-bookings-heading">
            <h2 id="past-bookings-heading" className="mb-3 text-sm font-bold text-foreground">
              Completed
            </h2>
            <div className="space-y-3">
              {done.map((r) => (
                <BookingCard key={r.id} request={r} />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
