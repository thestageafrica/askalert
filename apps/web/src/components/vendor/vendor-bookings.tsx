'use client';

import { useState } from 'react';
import { countOf } from '@askalert/core';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, cn } from '@askalert/ui';
import { ChipTabs } from '../app/chip-tabs';
import { EmptyState } from '../app/empty-state';
import { listCardClass } from '../app/list-card';
import { useListFilters } from '../app/list-filter-bar';
import { SearchFilter } from '../app/search-filter';
import { BookingPanel } from '../booking/booking-panel';
import { BookingCardBody } from './booking-card';
import { VENDOR_TABS, bookingServiceOptions, dedupeVendorBookings, filterVendorBookings, vendorEarnings, vendorTabCounts } from '../../lib/app/list-filters';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { bookingHref } from '../../lib/vendor/vendor-work';

export function VendorBookings() {
  const { bookings: stored, bookingsState, refreshDesk } = useVendorStore();
  const { filters, setFilter, clear } = useListFilters();
  const [selected, setSelected] = useState<string | null>(null);
  const now = Date.now();
  const all = dedupeVendorBookings(stored);
  const bookings = filterVendorBookings(all, filters, now);
  const counts = vendorTabCounts(all, now);
  const earnings = vendorEarnings(all);
  const open = bookings.find((b) => b.leadId === selected) ?? null;
  const older = filters.tab === 'older';

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="text-3xl font-extrabold tracking-tight">Bookings</h1>
        {all.length > 0 ? <p className="text-sm text-muted-foreground">{all.length} total</p> : null}
      </div>

      {bookingsState === 'loading' && all.length === 0 ? (
        <ul aria-busy="true" aria-label="Loading your bookings" className="space-y-3">
          {[1, 2, 3].map((n) => <li key={n} className="h-40 rounded-[1.4rem] bg-border/50 motion-safe:animate-pulse" />)}
        </ul>
      ) : bookingsState === 'failed' && all.length === 0 ? (
        <div role="alert" className="rounded-[1.4rem] border border-border/60 bg-card p-5">
          <p className="text-sm font-semibold text-foreground">Could not load your bookings.</p>
          <Button type="button" variant="secondary" className="mt-3" onClick={() => void refreshDesk()}>Try again</Button>
        </div>
      ) : all.length === 0 ? (
        <EmptyState title="No bookings yet" description="When a buyer accepts your quote and checks out, the job will show up here." action={<Button href="/vendor/leads/?filter=accepted">Open accepted leads</Button>} />
      ) : (
        <>
          <section aria-label="Payouts" className="grid grid-cols-2 gap-3">
            <Payout label="Waiting to be paid out" minor={earnings.owedMinor} className="bg-warning/15" />
            <Payout label="Paid out" minor={earnings.paidOutMinor} className="bg-success/15" />
          </section>
          <SearchFilter filters={filters} onChange={setFilter} onClear={clear} serviceOptions={bookingServiceOptions(all)} placeholder="Search job or area" />
          <ChipTabs label="Booking groups" value={older ? 'needs_action' : filters.tab} onChange={(tab) => setFilter('tab', tab)}
            tabs={[{ value: '', label: 'All', count: all.length }, ...VENDOR_TABS.map((tab) => ({ ...tab, count: counts[tab.value] }))]} />
          {older ? (
            <p className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
              <span>From more than 90 days ago</span>
              <button type="button" onClick={() => setFilter('tab', 'needs_action')} className="min-h-11 font-bold text-orange-text">Back to recent</button>
            </p>
          ) : null}
          {bookings.length === 0 ? (
            <EmptyState title={filters.tab === 'needs_action' ? 'Nothing to do right now' : 'No bookings here'} description="Try another tab or clear the filters." action={<Button type="button" variant="secondary" onClick={() => clear(true)}>Show all bookings</Button>} />
          ) : (
            <div className="lg:grid lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start lg:gap-6">
              <ul className="space-y-3">
                {bookings.map((booking) => (
                  <li key={booking.id}>
                    <a href={bookingHref(booking)} className={cn(listCardClass, 'lg:hidden')}><BookingCardBody booking={booking} now={now} /></a>
                    <button type="button" onClick={() => setSelected(booking.leadId)} aria-pressed={selected === booking.leadId} className={cn(listCardClass, 'hidden lg:block', selected === booking.leadId && 'border-orange-500 ring-1 ring-orange-500')}>
                      <BookingCardBody booking={booking} now={now} />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="hidden lg:block">
                {open ? <BookingPanel requestId={open.leadId} /> : <p className="rounded-[1.25rem] border border-dashed border-border/70 px-4 py-8 text-center text-sm text-muted-foreground">Pick a booking to see it here.</p>}
              </div>
            </div>
          )}
          {filters.tab === 'needs_action' && counts.older > 0 ? (
            <button type="button" onClick={() => setFilter('tab', 'older')} className="flex min-h-11 w-full items-center justify-between gap-3 border-t border-border/60 pt-2 text-sm text-muted-foreground">
              <span>Older: {countOf(counts.older, 'booking')} from more than 90 days ago</span>
              <span className="font-bold text-orange-text">Show</span>
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

function Payout({ label, minor, className }: { label: string; minor: number; className: string }) {
  return (
    <div className={cn('rounded-2xl px-4 py-3', className)}>
      <p className="text-xs font-semibold text-foreground">{label}</p>
      <p className="mt-1 text-lg font-extrabold tabular-nums text-foreground">{formatNaira(createMoney(minor))}</p>
    </div>
  );
}
