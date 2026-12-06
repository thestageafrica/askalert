'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { leadsUnlocked } from '@askalert/db';
import { Button, cn } from '@askalert/ui';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { usePlanStore } from '../../lib/app/plan-store';
import { listConversationsForMe } from '../../lib/app/conversation-remote';
import { useAuth } from '../../lib/auth/auth-provider';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { openQuotesAndDeals } from '../../lib/vendor/vendor-desk';
import { VendorStatusPanel } from './vendor-status-panel';
import { askSummaryShortTitle } from '../../lib/format-ask-summary';

export function VendorDashboard() {
  const {
    draft,
    leads,
    bookings,
    openLeads,
    dashboardStats,
    deskError,
    refreshDesk,
    isOnboardingComplete,
    ready,
    usingMockFallback,
  } = useVendorStore();
  const { planName } = usePlanStore();
  const { user, ready: authReady } = useAuth();
  const unlocked = leadsUnlocked(draft.status);
  const [chatUnread, setChatUnread] = useState(0);

  useEffect(() => {
    if (!webSupabaseEnabled() || !authReady || !user || !unlocked) {
      return;
    }
    let cancelled = false;
    void listConversationsForMe().then((result) => {
      if (cancelled || !('conversations' in result)) {
        return;
      }
      const unread = result.conversations
        .filter((row) => row.kind === 'buyer_vendor')
        .reduce((sum, row) => sum + (row.unread > 0 ? row.unread : 0), 0);
      setChatUnread(unread);
    });
    return () => {
      cancelled = true;
    };
  }, [authReady, user, unlocked]);

  const needsReply = useMemo(
    () =>
      leads
        .filter((lead) => lead.status === 'new' || lead.status === 'questioned' || lead.unread)
        .slice(0, 5),
    [leads],
  );

  const openQuotes = useMemo(() => {
    return openQuotesAndDeals(leads)
      .filter((row) => row.quote.status !== 'accepted' && row.lead.status !== 'accepted')
      .slice(0, 4);
  }, [leads]);

  const upcomingBookings = useMemo(
    () =>
      bookings
        .filter((b) => b.status === 'upcoming' || b.status === 'awaiting_payment' || b.status === 'paid')
        .slice(0, 4),
    [bookings],
  );

  if (!ready) {
    return <div className="h-48 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />;
  }

  if (!isOnboardingComplete && draft.status === 'draft') {
    return (
      <div className="rounded-[1.5rem] border border-border/60 bg-card p-6 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Get started</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Finish vendor onboarding</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Tell us who you are, what you offer, and where you work. Takes a few minutes — we save every
          step.
        </p>
        <Button href="/vendor/onboarding/" className="mt-6">
          Continue onboarding
        </Button>
      </div>
    );
  }

  const openCount = unlocked ? (dashboardStats?.openLeads ?? openLeads) : 0;
  const quotesSent = dashboardStats?.quotesSent ?? leads.filter((lead) => lead.activeQuote).length;
  const bookingCount = dashboardStats?.bookings ?? bookings.length;
  const primaryCta = unlocked
    ? { href: '/vendor/leads/', label: openCount > 0 ? `Open leads (${openCount})` : 'Open leads' }
    : { href: '/vendor/profile/', label: 'Finish profile' };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor home</p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">
            {draft.displayName || 'Your workspace'}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Plan: {planName}
            {usingMockFallback ? ' · Demo mode' : ''}
          </p>
        </div>
        <Button href={primaryCta.href} className="min-h-11">
          {primaryCta.label}
        </Button>
      </div>

      <VendorStatusPanel />

      {deskError ? (
        <div className="rounded-xl border border-border/60 bg-card px-3 py-3 text-sm" role="alert">
          <p className="font-semibold">{deskError}</p>
          <Button className="mt-2 min-h-11" variant="secondary" onClick={() => void refreshDesk()}>
            Retry stats
          </Button>
        </div>
      ) : null}

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)] lg:items-start lg:gap-6">
        {/* Left: metrics + response stats */}
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <SummaryCard
              label="Open leads"
              value={unlocked ? String(openCount) : 'Locked'}
              href="/vendor/leads/"
              highlight
            />
            <SummaryCard
              label="Quotes sent"
              value={unlocked ? String(quotesSent) : '—'}
              href="/vendor/quotes/"
            />
            <SummaryCard
              label="Chat unread"
              value={unlocked ? String(chatUnread) : '—'}
              href="/vendor/chat/"
              highlight={chatUnread > 0}
            />
            <SummaryCard label="Bookings" value={String(bookingCount)} href="/vendor/bookings/" />
          </div>

          {dashboardStats && unlocked ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <StatLine
                label="Response rate"
                value={`${Math.round(dashboardStats.responseRate * 100)}%`}
              />
              <StatLine
                label="Acceptance rate"
                value={`${Math.round(dashboardStats.acceptanceRate * 100)}%`}
              />
              <StatLine
                label="Time to first quote"
                value={
                  dashboardStats.timeToFirstQuoteMinutes == null
                    ? '—'
                    : `${Math.round(dashboardStats.timeToFirstQuoteMinutes)} min`
                }
              />
            </div>
          ) : null}

          {/* Mobile: latest leads feed */}
          {unlocked ? (
            <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm lg:hidden">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-extrabold text-foreground">Latest leads</h2>
                <Link href="/vendor/leads/" className="text-sm font-bold text-orange-text">
                  Inbox
                </Link>
              </div>
              {leads.length === 0 ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  No leads yet. Keep services and areas up to date.
                </p>
              ) : (
                <ul className="mt-4 space-y-3">
                  {leads.slice(0, 4).map((lead) => (
                    <li key={lead.id}>
                      <Link
                        href={`/vendor/leads/?lead=${encodeURIComponent(lead.id)}`}
                        className="block rounded-2xl border border-border/60 px-4 py-3 transition hover:border-orange-500/40"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-sm font-extrabold text-foreground">
                              {askSummaryShortTitle(lead.summary, lead.title)}
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {lead.area} · {formatNaira(createMoney(lead.budgetMinor))}
                            </p>
                          </div>
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                              lead.status === 'new'
                                ? 'bg-orange-500 text-navy-900'
                                : 'bg-card-muted text-muted-foreground',
                            )}
                          >
                            {lead.status}
                          </span>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : (
            <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm lg:hidden">
              <h2 className="text-sm font-extrabold text-foreground">Leads</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Leads open when you are approved. Until then, keep your profile up to date.
              </p>
            </section>
          )}

          <p className="text-xs text-muted-foreground lg:hidden">
            Services, hours, earnings, and plan live under Profile.
          </p>
        </div>

        {/* Right / desktop: Today workspace */}
        <aside className="hidden space-y-4 lg:block">
          <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
            <h2 className="text-sm font-extrabold text-foreground">Today</h2>
            <p className="mt-1 text-xs text-muted-foreground">What needs you next</p>

            {!unlocked ? (
              <p className="mt-4 text-sm text-muted-foreground">
                Approval unlocks leads, quotes, and chat here.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                {chatUnread > 0 ? (
                  <TodayRow
                    label={`${chatUnread} unread chat${chatUnread === 1 ? '' : 's'}`}
                    href="/vendor/chat/"
                    accent
                  />
                ) : null}

                <TodayBlock title="Leads needing reply" empty="All caught up on leads.">
                  {needsReply.map((lead) => (
                    <TodayLink
                      key={lead.id}
                      href={`/vendor/leads/?lead=${encodeURIComponent(lead.id)}`}
                      title={askSummaryShortTitle(lead.summary, lead.title)}
                      meta={`${lead.area} · ${lead.status}`}
                    />
                  ))}
                </TodayBlock>

                <TodayBlock title="Open quotes" empty="No open quotes." href="/vendor/quotes/">
                  {openQuotes.map((row) => (
                    <TodayLink
                      key={`${row.lead.id}-${row.quote.id}`}
                      href={`/vendor/leads/?lead=${encodeURIComponent(row.lead.id)}`}
                      title={askSummaryShortTitle(row.lead.summary, row.lead.title)}
                      meta={`${formatNaira(createMoney(row.quote.amountMinor))} · ${row.nextAction}`}
                    />
                  ))}
                </TodayBlock>

                <TodayBlock title="Upcoming bookings" empty="No upcoming bookings." href="/vendor/bookings/">
                  {upcomingBookings.map((booking) => (
                    <TodayLink
                      key={booking.id}
                      href="/vendor/bookings/"
                      title={booking.title}
                      meta={`${formatNaira(createMoney(booking.amountMinor))} · ${booking.status}`}
                    />
                  ))}
                </TodayBlock>
              </div>
            )}
          </section>

          {unlocked && needsReply.length === 0 && leads.length > 0 ? (
            <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-extrabold text-foreground">Latest leads</h2>
                <Link href="/vendor/leads/" className="text-sm font-bold text-orange-text">
                  Inbox
                </Link>
              </div>
              <ul className="mt-3 space-y-2">
                {leads.slice(0, 3).map((lead) => (
                  <li key={lead.id}>
                    <Link
                      href={`/vendor/leads/?lead=${encodeURIComponent(lead.id)}`}
                      className="block rounded-xl px-2 py-2 transition hover:bg-card-muted"
                    >
                      <p className="truncate text-sm font-bold text-foreground">
                        {askSummaryShortTitle(lead.summary, lead.title)}
                      </p>
                      <p className="text-xs text-muted-foreground">{lead.area}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  href,
  highlight = false,
}: {
  label: string;
  value: string;
  href: string;
  highlight?: boolean;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'rounded-[1.35rem] border p-4 shadow-sm transition hover:-translate-y-0.5',
        highlight
          ? 'border-orange-500/35 bg-gradient-to-br from-orange-500/12 to-card'
          : 'border-border/60 bg-card',
      )}
    >
      <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-2 text-2xl font-extrabold text-foreground">{value}</p>
    </Link>
  );
}

function StatLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[1.25rem] border border-border/60 bg-card px-4 py-3">
      <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-extrabold text-foreground">{value}</p>
    </div>
  );
}

function TodayRow({
  label,
  href,
  accent,
}: {
  label: string;
  href: string;
  accent?: boolean;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'flex min-h-11 items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm font-bold transition',
        accent
          ? 'border-orange-500/40 bg-orange-500/10 text-foreground'
          : 'border-border/60 text-foreground hover:border-orange-500/40',
      )}
    >
      <span>{label}</span>
      <span className="text-orange-text">Open</span>
    </Link>
  );
}

function TodayBlock({
  title,
  empty,
  href,
  children,
}: {
  title: string;
  empty: string;
  href?: string;
  children: React.ReactNode;
}) {
  const childArray = (Array.isArray(children) ? children : [children]).flat().filter(Boolean);

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{title}</h3>
        {href ? (
          <Link href={href} className="text-xs font-bold text-orange-text">
            View
          </Link>
        ) : null}
      </div>
      {childArray.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-1">{children}</ul>
      )}
    </div>
  );
}

function TodayLink({
  href,
  title,
  meta,
}: {
  href: string;
  title: string;
  meta: string;
}) {
  return (
    <li>
      <Link
        href={href}
        className="block rounded-xl px-2 py-2 transition hover:bg-card-muted"
      >
        <p className="truncate text-sm font-bold text-foreground">{title}</p>
        <p className="truncate text-xs text-muted-foreground">{meta}</p>
      </Link>
    </li>
  );
}
