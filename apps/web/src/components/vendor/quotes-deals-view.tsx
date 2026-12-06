'use client';

import Link from 'next/link';
import { leadsUnlocked } from '@askalert/db';
import { Button } from '@askalert/ui';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { openQuotesAndDeals } from '../../lib/vendor/vendor-desk';
import { VendorStatusPanel } from './vendor-status-panel';
import { EmptyState } from '../app/empty-state';
import { askSummaryShortTitle } from '../../lib/format-ask-summary';

export function QuotesDealsView() {
  const { leads, bookings, draft, ready, usingMockFallback } = useVendorStore();
  const rows = openQuotesAndDeals(leads);
  const accepted = rows.filter((row) => row.quote.status === 'accepted' || row.lead.status === 'accepted');
  const open = rows.filter((row) => row.quote.status !== 'accepted' && row.lead.status !== 'accepted');

  if (!ready) {
    return <div className="h-48 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />;
  }

  if (!leadsUnlocked(draft.status)) {
    return (
      <div className="space-y-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Quotes & Deals</h1>
          <p className="mt-2 text-sm text-muted-foreground">Opens when you are approved.</p>
        </div>
        <VendorStatusPanel />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Quotes & Deals</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {usingMockFallback
            ? 'Demo negotiations for local development.'
            : 'Open quotes and negotiations. Accepted deals move to Bookings.'}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button href="/vendor/leads/?filter=quoted" variant="secondary" className="min-h-11">
          Quoted leads
        </Button>
        <Button href="/vendor/bookings/" className="min-h-11">
          Bookings ({bookings.length})
        </Button>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="No open quotes yet"
          description="Send a quote from a lead. It will stay here with status and next action after refresh."
          action={<Button href="/vendor/leads/">Open leads</Button>}
        />
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-sm font-extrabold text-foreground">Open negotiations</h2>
            {open.length === 0 ? (
              <p className="text-sm text-muted-foreground">No active negotiations right now.</p>
            ) : (
              <DealTable rows={open} />
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-sm font-extrabold text-foreground">Accepted → Bookings</h2>
            {accepted.length === 0 && bookings.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Accepted quotes will appear here, then under Bookings.
              </p>
            ) : (
              <>
                {accepted.length > 0 ? <DealTable rows={accepted} /> : null}
                {bookings.length > 0 ? (
                  <ul className="mt-3 space-y-2 md:hidden">
                    {bookings.map((booking) => (
                      <li
                        key={booking.id}
                        className="rounded-[1.25rem] border border-border/60 bg-card px-4 py-3"
                      >
                        <p className="font-extrabold">{booking.title}</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {formatNaira(createMoney(booking.amountMinor))} · {booking.status}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function DealTable({
  rows,
}: {
  rows: ReturnType<typeof openQuotesAndDeals>;
}) {
  return (
    <>
      <ul className="space-y-3 md:hidden">
        {rows.map((row) => (
          <li key={`${row.lead.id}-${row.quote.id}`}>
            <Link
              href={`/vendor/leads/?lead=${encodeURIComponent(row.lead.id)}`}
              className="block rounded-[1.25rem] border border-border/60 bg-card px-4 py-3"
            >
              <p className="font-extrabold text-foreground">
                {askSummaryShortTitle(row.lead.summary, row.lead.title)}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {formatNaira(createMoney(row.quote.amountMinor))} · {row.quote.status}
              </p>
              <p className="mt-2 text-xs font-semibold text-orange-text">{row.nextAction}</p>
            </Link>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto rounded-[1.25rem] border border-border/60 md:block">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-card-muted/60 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-bold">Lead</th>
              <th className="px-4 py-3 font-bold">Amount</th>
              <th className="px-4 py-3 font-bold">State</th>
              <th className="px-4 py-3 font-bold">Last activity</th>
              <th className="px-4 py-3 font-bold">Next action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.lead.id}-${row.quote.id}`} className="border-t border-border/50">
                <td className="px-4 py-3">
                  <Link
                    href={`/vendor/leads/?lead=${encodeURIComponent(row.lead.id)}`}
                    className="font-extrabold text-foreground hover:text-orange-text"
                  >
                    {askSummaryShortTitle(row.lead.summary, row.lead.title)}
                  </Link>
                  <p className="text-xs text-muted-foreground">{row.lead.area}</p>
                </td>
                <td className="px-4 py-3 font-semibold">
                  {formatNaira(createMoney(row.quote.amountMinor))}
                </td>
                <td className="px-4 py-3 capitalize">{row.quote.status}</td>
                <td className="px-4 py-3 text-muted-foreground">
                  {new Date(row.lastActivityAt).toLocaleString('en-NG')}
                </td>
                <td className="px-4 py-3">{row.nextAction}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
