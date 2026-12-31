'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { leadsUnlocked } from '@askalert/db';
import { Button, cn } from '@askalert/ui';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { QUOTE_STATUS, openQuotesAndDeals } from '../../lib/vendor/vendor-desk';
import { stageLabel } from '../../lib/app/booking-links-remote';
import { dedupeVendorBookings } from '../../lib/app/list-filters';
import { bookingHref } from '../../lib/vendor/vendor-work';
import { vendorChatHref } from '../../lib/app/static-nav';
import { VendorStatusPanel } from './vendor-status-panel';
import { EmptyState } from '../app/empty-state';
import type { VendorLead, VendorQuoteStatus } from '../../lib/vendor/types';

type DealRow = ReturnType<typeof openQuotesAndDeals>[number];

function statusChipClass(status: VendorQuoteStatus | string): string {
  switch (status) {
    case 'accepted':
      return 'bg-success/15 text-success';
    case 'countered':
      return 'bg-orange-500/15 text-orange-text';
    case 'viewed':
      return 'bg-navy-950/10 text-foreground';
    case 'declined':
    case 'expired':
    case 'withdrawn':
      return 'bg-card-muted text-muted-foreground';
    default:
      return 'bg-orange-500 text-navy-900';
  }
}

function primaryAction(row: DealRow): { label: string; href: string } {
  const leadHref = `/vendor/leads/?lead=${encodeURIComponent(row.lead.id)}`;
  const status = row.quote.status;

  if (status === 'accepted' || row.lead.status === 'accepted' || row.lead.status === 'booked') {
    return { label: 'Booking', href: row.lead.requestId ? bookingHref({ leadId: row.lead.requestId }) : '/vendor/bookings/' };
  }
  if (status === 'countered') {
    return { label: 'Change price', href: leadHref };
  }
  if (row.lead.chatId) {
    return { label: 'Open chat', href: vendorChatHref(row.lead.chatId) };
  }
  if (status === 'sent' || status === 'viewed') {
    return { label: 'Open lead', href: leadHref };
  }
  return { label: 'Open lead', href: leadHref };
}

function buyerLabel(lead: VendorLead): string {
  const alias = lead.buyerAlias?.trim();
  if (alias && !/^buyer$/i.test(alias)) {
    return alias.replace(/^buyer\s*[·•\-–:]\s*/i, '').trim() || alias;
  }
  return lead.title;
}

function formatActivity(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-NG', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function QuotesDealsView() {
  const { leads, bookings: stored, draft, ready, usingMockFallback } = useVendorStore();
  const bookings = dedupeVendorBookings(stored);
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
              <DealList rows={open} />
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
                {accepted.length > 0 ? <DealList rows={accepted} /> : null}
                {bookings.length > 0 ? (
                  <ul className="mt-3 space-y-2">
                    {bookings.map((booking) => (
                      <li
                        key={booking.id}
                        className="rounded-[1.25rem] border border-border/60 bg-card px-4 py-3"
                      >
                        <Link href={bookingHref(booking)} className="font-extrabold">{booking.title}</Link>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {booking.amountMinor > 0 ? `${formatNaira(createMoney(booking.amountMinor))} · ` : ''}{stageLabel(booking.currentStage)}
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

function DealList({ rows }: { rows: DealRow[] }) {
  const router = useRouter();

  return (
    <>
      {/* Mobile cards */}
      <ul className="space-y-3 lg:hidden">
        {rows.map((row) => {
          const action = primaryAction(row);
          return (
            <li key={`${row.lead.id}-${row.quote.id}`}>
              <div className="rounded-[1.25rem] border border-border/60 bg-card px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-extrabold text-foreground">
                      {buyerLabel(row.lead)}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {formatNaira(createMoney(row.quote.amountMinor))}
                      {row.lead.area ? ` · ${row.lead.area}` : ''}
                    </p>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                      statusChipClass(row.quote.status),
                    )}
                  >
                    {QUOTE_STATUS[row.quote.status]}
                  </span>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{row.nextAction}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button href={action.href} className="min-h-11">
                    {action.label}
                  </Button>
                  {action.label !== 'Open lead' ? (
                    <Button
                      href={`/vendor/leads/?lead=${encodeURIComponent(row.lead.id)}`}
                      variant="secondary"
                      className="min-h-11"
                    >
                      Open lead
                    </Button>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto rounded-[1.25rem] border border-border/60 lg:block">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-card-muted/60 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-bold">Buyer</th>
              <th className="px-4 py-3 font-bold">Amount</th>
              <th className="px-4 py-3 font-bold">Status</th>
              <th className="px-4 py-3 font-bold">Last activity</th>
              <th className="px-4 py-3 font-bold">Next action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const action = primaryAction(row);
              const leadHref = `/vendor/leads/?lead=${encodeURIComponent(row.lead.id)}`;
              return (
                <tr
                  key={`${row.lead.id}-${row.quote.id}`}
                  className="cursor-pointer border-t border-border/50 transition hover:bg-card-muted/50"
                  tabIndex={0}
                  onClick={() => router.push(leadHref)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      router.push(leadHref);
                    }
                  }}
                >
                  <td className="px-4 py-3">
                    <p className="font-extrabold text-foreground">{buyerLabel(row.lead)}</p>
                    <p className="text-xs text-muted-foreground">
                      {row.lead.title}
                      {row.lead.area ? ` · ${row.lead.area}` : ''}
                    </p>
                  </td>
                  <td className="px-4 py-3 font-semibold">
                    {formatNaira(createMoney(row.quote.amountMinor))}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        'inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                        statusChipClass(row.quote.status),
                      )}
                    >
                      {QUOTE_STATUS[row.quote.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {formatActivity(row.lastActivityAt)}
                  </td>
                  <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                    <Link
                      href={action.href}
                      className="inline-flex min-h-11 items-center font-bold text-orange-text hover:underline"
                    >
                      {action.label}
                    </Link>
                    <p className="mt-0.5 text-xs text-muted-foreground">{row.nextAction}</p>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
