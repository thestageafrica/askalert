'use client';

import { Suspense, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { visitWhen } from '@askalert/core';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { EmptyState } from '../../../components/app/empty-state';
import { ListFilterBar, useListFilters } from '../../../components/app/list-filter-bar';
import { ListCardBody, listCardClass } from '../../../components/app/list-card';
import { BookingPanel } from '../../../components/booking/booking-panel';
import {
  VENDOR_TABS,
  bookingServiceOptions,
  dedupeVendorBookings,
  filterVendorBookings,
  vendorEarnings,
  vendorNextLabel,
  vendorTabCounts,
} from '../../../lib/app/list-filters';
import { stageLabel } from '../../../lib/app/booking-links-remote';
import { BOOKING_STEPS, bookingStep, shortDate } from '../../../lib/app/list-cards';
import { askSummaryField, askSummaryServices, askSummaryShortTitle } from '../../../lib/format-ask-summary';
import { useVendorStore } from '../../../lib/vendor/vendor-store';
import type { VendorBooking } from '../../../lib/vendor/types';

function nextLabel(booking: VendorBooking): string | null {
  return booking.visitChangeBy === 'buyer' ? 'Answer a reschedule request' : vendorNextLabel(booking.nextActionKey);
}

function BookingCardBody({ booking }: { booking: VendorBooking }) {
  const next = nextLabel(booking);
  const step = bookingStep(booking);
  return (
    <ListCardBody
      eyebrow={booking.serviceName ?? 'Booking'}
      title={askSummaryShortTitle(booking.title, 'Booking')}
      badge={
        <span className="inline-block max-w-[9rem] rounded-full bg-card-muted px-3 py-1 text-center text-[11px] font-bold text-foreground">
          {stageLabel(booking.currentStage)}
        </span>
      }
      facts={[
        { label: 'Service', value: askSummaryServices(booking.title) },
        { label: 'Needed', value: askSummaryField(booking.title, 'Needed') },
        { label: 'Amount', value: booking.amountMinor > 0 ? formatNaira(createMoney(booking.amountMinor)) : null },
        { label: 'Visit', value: booking.visitAt ? visitWhen(booking.visitAt) : null },
        { label: 'Booked', value: booking.visitAt ? null : shortDate(booking.when) },
      ]}
      progress={step === null ? null : { label: 'Job progress', steps: BOOKING_STEPS, current: step }}
      note={next ?? (step === null ? 'Closed. Nothing to do.' : step === 2 ? 'Finished.' : 'Nothing for you to do right now.')}
      actionNeeded={Boolean(next)}
    />
  );
}

function VendorBookingsBody() {
  const { bookings: rawBookings } = useVendorStore();
  const allBookings = dedupeVendorBookings(rawBookings);
  const { filters, setFilter, clear } = useListFilters();
  const [selected, setSelected] = useState<string | null>(null);
  const now = Date.now();
  const bookings = filterVendorBookings(allBookings, filters, now);
  const counts = vendorTabCounts(allBookings, now);
  const earnings = vendorEarnings(allBookings);
  const open = bookings.find((b) => b.leadId === selected) ?? null;

  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
      <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Bookings</h1>
      <p className="mt-2 text-sm text-muted-foreground">Open a booking to see the details and take the next step.</p>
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
        {allBookings.length === 0 ? (
          <EmptyState
            title="No bookings yet"
            description="When a buyer accepts your quote and checks out, the job will show up here."
            action={<Button href="/vendor/leads/?filter=accepted">Open accepted leads</Button>}
          />
        ) : (
          <div className="lg:grid lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start lg:gap-6">
            <ul className="space-y-3">
              {bookings.map((booking) => (
                <li key={booking.id}>
                  <a
                    href={'/vendor/bookings/detail/?id=' + encodeURIComponent(booking.leadId)}
                    className={cn(listCardClass, 'lg:hidden')}
                  >
                    <BookingCardBody booking={booking} />
                  </a>
                  <button
                    type="button"
                    onClick={() => setSelected(booking.leadId)}
                    aria-pressed={selected === booking.leadId}
                    className={cn(listCardClass, 'hidden lg:block', selected === booking.leadId && 'border-orange-500 ring-1 ring-orange-500')}
                  >
                    <BookingCardBody booking={booking} />
                  </button>
                </li>
              ))}
            </ul>
            <div className="hidden lg:block">
              {open ? (
                <BookingPanel requestId={open.leadId} />
              ) : (
                <p className="rounded-[1.25rem] border border-dashed border-border/70 px-4 py-8 text-center text-sm text-muted-foreground">
                  Pick a booking to see it here.
                </p>
              )}
            </div>
          </div>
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
