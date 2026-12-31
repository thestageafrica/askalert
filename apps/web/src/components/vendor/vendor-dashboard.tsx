'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { leadsUnlocked } from '@askalert/db';
import { Button, cn } from '@askalert/ui';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { usePlanStore } from '../../lib/app/plan-store';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { useVendorPlanAllowances } from '../../lib/vendor/use-vendor-plan-allowances';
import { VendorStatusPanel } from './vendor-status-panel';
import { askSummaryShortTitle } from '../../lib/format-ask-summary';
import { EarningsSnapshot } from './earnings-snapshot';
import { authClient } from '../../lib/auth/supabase-auth';
import { getVendorBankState } from '../../lib/vendor/vendor-bank-remote';
import { placeName } from '../../lib/app/list-cards';
import { useUnreadTotal } from '../../lib/app/use-unread-total';
import { HomeHeading, HomeHero, HomeMeter, greeting, homeCard, homeRow } from '../app/home-parts';
import { ChannelCard } from '../app/channel-card';
import { ClubHomeEntry } from '../club/home-entry';
import { FromAskAlert } from '../app/blog-parts';
import { InviteColleagues } from './invite-colleagues';
import { PlugBanner } from '../app/plug-parts';
import { WhatsAppWindowCard } from '../app/whatsapp-window';

function timeAgo(iso: string): string {
  const diff = Date.now() - Date.parse(iso);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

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
  const { planName, ready: planReady } = usePlanStore();
  const { chatRemaining, chatLimit, chatLabel, chatCovered, leadRemaining, leadLimit, leadLabel } =
    useVendorPlanAllowances();
  const unlocked = leadsUnlocked(draft.status);
  const unreadChats = useUnreadTotal('vendor');
  // The payout account is confirmed on the server (name checked), not typed into the draft.
  const [channel, setChannel] = useState(false);
  const [bankConfirmed, setBankConfirmed] = useState(false);
  useEffect(() => {
    const client = authClient();
    if (!client) return;
    void getVendorBankState(client).then((r) => {
      if (r.ok) setBankConfirmed(Boolean(r.data.account));
    });
  }, []);

  const needsReply = useMemo(
    () =>
      leads
        .filter((lead) => lead.status === 'new' || lead.status === 'questioned' || lead.unread),
    [leads],
  );

  const upcomingBookings = useMemo(
    () =>
      bookings
        .filter((b) => b.status === 'upcoming' || b.status === 'awaiting_payment' || b.status === 'paid'),
    [bookings],
  );

  const openCount = unlocked ? (dashboardStats?.openLeads ?? openLeads) : 0;
  const quotesSent = dashboardStats?.quotesSent ?? leads.filter((lead) => lead.activeQuote).length;

  /* Loading skeleton */
  if (!ready) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-20 animate-pulse rounded-2xl bg-card-muted" />
        <div className="h-28 animate-pulse rounded-2xl bg-card-muted" />
        <div className="grid grid-cols-2 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-20 animate-pulse rounded-2xl bg-card-muted" />
          ))}
        </div>
        <div className="h-48 animate-pulse rounded-2xl bg-card-muted" />
      </div>
    );
  }

  /* Onboarding prompt */
  if (!isOnboardingComplete && draft.status === 'draft') {
    return (
      <div className="rounded-[1.5rem] border border-border/60 bg-card p-6 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Get started</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Finish vendor onboarding</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Tell us who you are, what you offer, and where you work. Takes a few minutes — we save every step.
        </p>
        <Button href="/vendor/onboarding/" className="mt-6">
          Continue onboarding
        </Button>
      </div>
    );
  }

  /* Primary CTA logic */
  let nextActionHref = '/vendor/leads/';
  let nextActionLabel = 'Open leads';
  if (!unlocked) {
    nextActionHref = '/vendor/profile/';
    nextActionLabel = 'Finish profile to get approved';
  } else if (needsReply.length > 0) {
    const first = needsReply[0]!;
    nextActionHref = `/vendor/leads/?lead=${encodeURIComponent(first.id)}`;
    nextActionLabel = 'Reply to the first one';
  } else if (openCount > 0) {
    nextActionLabel = `Open leads (${openCount})`;
  }

  const verificationLabel = (() => {
    if (draft.status === 'approved') return 'ID checked';
    if (draft.status === 'pending_review') return 'Pending review';
    return 'Verification pending';
  })();

  /* Profile strength */
  const profileChecklist = [
    {
      label: 'Selfie / photo',
      done: Boolean(draft.documents.find((d) => d.kind === 'selfie_with_id')),
      href: '/vendor/profile/',
    },
    {
      label: 'Business description',
      done: Boolean(draft.businessDescription?.trim()),
      href: '/vendor/profile/',
    },
    {
      label: 'Services',
      done: draft.serviceSlugsByCategory
        ? Object.values(draft.serviceSlugsByCategory).flat().length > 0
        : false,
      href: '/vendor/services/',
    },
    { label: 'Service areas', done: draft.areaSlugs.length > 0, href: '/vendor/services/' },
    {
      label: 'Price list',
      done: draft.serviceRateCards.length > 0 || (draft.rateCards ?? []).length > 0,
      href: '/vendor/rate-cards/',
    },
    {
      label: 'ID document',
      done: Boolean(
        draft.documents.find((d) => d.kind === 'government_id' || d.kind === 'passport_photo'),
      ),
      href: '/vendor/onboarding/?step=documents',
    },
    {
      label: 'Bank account',
      done: bankConfirmed,
      href: '/vendor/account/payout/',
    },
  ];
  const doneCount = profileChecklist.filter((c) => c.done).length;
  const strengthPct = Math.round((doneCount / profileChecklist.length) * 100);

  const missing = profileChecklist.filter((item) => !item.done);
  const displayName = draft.displayName || 'Vendor';

  return (
    <div className="space-y-6 lg:space-y-8">
      <HomeHero image="/brand/askalert-images-2.jpg" flip className="-mx-4 -mt-6 rounded-b-3xl px-4 pb-6 pt-6 md:mx-0 md:mt-0 md:rounded-3xl md:p-6 lg:p-8">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-surface/85">
          <p>{greeting(new Date().getHours())}, {displayName}</p>
          <p className="flex flex-wrap gap-2 text-xs font-bold">
            <span className="rounded-full border border-surface/25 px-3 py-1">{verificationLabel}</span>
            {usingMockFallback ? <span className="rounded-full border border-surface/25 px-3 py-1">Demo mode</span> : null}
          </p>
        </div>
        <h1 className="mt-3 max-w-2xl text-balance text-2xl font-extrabold tracking-tight lg:text-4xl">
          {!unlocked
            ? 'Finish your profile to open leads'
            : needsReply.length > 0
              ? `${needsReply.length} lead${needsReply.length === 1 ? ' is' : 's are'} waiting for your reply`
              : openCount > 0
                ? `${openCount} open lead${openCount === 1 ? '' : 's'} for you`
                : 'You are all caught up'}
        </h1>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button href={nextActionHref}>{nextActionLabel}</Button>
          {unlocked ? <Button href="/vendor/availability/" variant="ghost" className="border-surface/30 text-surface hover:bg-surface/10 dark:hover:bg-surface/10">Set your hours</Button> : null}
        </div>
      </HomeHero>

      <WhatsAppWindowCard side="vendor" onChannel={setChannel} />

      <VendorStatusPanel />

      {deskError ? (
        <div className={cn(homeCard, 'p-4 text-sm')} role="alert">
          <p className="font-semibold">{deskError}</p>
          <Button className="mt-2" variant="secondary" onClick={() => void refreshDesk()}>Retry</Button>
        </div>
      ) : null}

      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <Figure label="Open leads" value={unlocked ? String(openCount) : 'Locked'} href="/vendor/leads/" accent={openCount > 0} />
        <Figure label="Unread chats" value={unlocked ? String(unreadChats) : '—'} href="/vendor/chat/" accent={unreadChats > 0} />
        <Figure label="Quotes sent" value={unlocked ? String(quotesSent) : '—'} href="/vendor/quotes/" />
        <Figure label="Upcoming jobs" value={String(upcomingBookings.length)} href="/vendor/bookings/" />
      </ul>

      <div className="grid grid-cols-1 gap-7 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:gap-8">
        <div className="min-w-0 space-y-7">
          <section aria-labelledby="leads-heading">
            <HomeHeading id="leads-heading" title="Leads to answer" href={unlocked ? '/vendor/leads/' : undefined} />
            {!unlocked ? (
              <Quiet>Leads open once your account is approved.</Quiet>
            ) : needsReply.length === 0 ? (
              <Quiet>No lead is waiting for you.</Quiet>
            ) : (
              <ul className="space-y-2">
                {needsReply.slice(0, 4).map((lead) => (
                  <li key={lead.id}>
                    <Link href={`/vendor/leads/?lead=${encodeURIComponent(lead.id)}`} className={homeRow}>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-extrabold text-foreground">{askSummaryShortTitle(lead.summary, lead.categoryName || lead.title)}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{placeName(lead.area) ?? lead.area}{lead.createdAt ? ` · ${timeAgo(lead.createdAt)}` : ''}</span>
                      </span>
                      <span className={cn('shrink-0 rounded-full px-3 py-1 text-xs font-bold', lead.status === 'new' || lead.unread ? 'bg-orange-500 text-navy-900' : 'bg-card-muted text-muted-foreground')}>
                        {lead.status === 'new' ? 'New' : lead.unread ? 'Unread' : 'Question'}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="jobs-heading">
            <HomeHeading id="jobs-heading" title="Upcoming jobs" href="/vendor/bookings/" />
            {upcomingBookings.length === 0 ? <Quiet>No job is booked yet.</Quiet> : (
              <ul className="space-y-2">
                {upcomingBookings.slice(0, 4).map((booking) => (
                  <li key={booking.id}>
                    <Link href="/vendor/bookings/" className={homeRow}>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-extrabold text-foreground">{booking.title}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {booking.scheduledAt ? new Date(booking.scheduledAt).toLocaleString('en-NG', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : booking.when} · {formatNaira(createMoney(booking.amountMinor))}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-card-muted px-3 py-1 text-xs font-bold text-muted-foreground">{JOB[booking.status] ?? booking.status.replaceAll('_', ' ')}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {dashboardStats && unlocked && quotesSent > 0 ? (
            <section aria-labelledby="results-heading">
              <HomeHeading id="results-heading" title="How you are doing" />
              <dl className={cn(homeCard, 'grid grid-cols-3 divide-x divide-border/60 py-4 text-center')}>
                {([
                  ['Leads opened', `${Math.round(dashboardStats.responseRate * 100)}%`],
                  ['Quotes accepted', `${Math.round(dashboardStats.acceptanceRate * 100)}%`],
                  ['First quote after', dashboardStats.timeToFirstQuoteMinutes == null ? '—' : duration(dashboardStats.timeToFirstQuoteMinutes)],
                ] as const).map(([label, value]) => <div key={label} className="flex flex-col-reverse px-2"><dt className="mt-1 text-xs text-muted-foreground">{label}</dt><dd className="text-xl font-extrabold tabular-nums text-foreground">{value}</dd></div>)}
              </dl>
            </section>
          ) : null}
        </div>

        <div className="min-w-0 space-y-7">
          <section aria-labelledby="earnings-heading">
            <HomeHeading id="earnings-heading" title="Earnings" href="/vendor/earnings/" />
            <div className={cn(homeCard, 'p-4 pt-1')}><EarningsSnapshot /></div>
          </section>

          <section aria-labelledby="plan-heading">
            <HomeHeading id="plan-heading" title="Your plan" href="/vendor/plan/" link="View plan" />
            {planReady ? (
              <div className={cn(homeCard, 'space-y-4 p-4')}>
                <p className="text-sm font-bold text-orange-text">{planName}</p>
                <Allowance label="Chat messages" text={chatLabel} used={chatLimit - chatRemaining} limit={chatLimit} note={chatCovered ? 'Credit pays for the next ones.' : null} />
                <Allowance label="Lead alerts" text={leadLabel} used={leadLimit - leadRemaining} limit={leadLimit} note={null} />
              </div>
            ) : <div className="h-24 rounded-3xl bg-card-muted motion-safe:animate-pulse" aria-busy="true" />}
          </section>

          {missing.length ? (
            <section aria-labelledby="profile-heading">
              <HomeHeading id="profile-heading" title={`Profile ${strengthPct}% complete`} />
              <div className={cn(homeCard, 'p-4')}>
                <HomeMeter percent={strengthPct} label="Profile complete" done={strengthPct === 100} />
                <ul className="mt-3 divide-y divide-border/60">
                  {missing.map((item) => <li key={item.label}><Link href={item.href} className="flex min-h-11 items-center justify-between gap-3 text-sm font-semibold text-foreground">{item.label}<span className="font-bold text-orange-text">Add</span></Link></li>)}
                </ul>
              </div>
            </section>
          ) : null}
        </div>
      </div>
      {unlocked ? <InviteColleagues /> : null}
      <PlugBanner mode="vendor" />
      <FromAskAlert mode="vendor" />
      <ClubHomeEntry side="export" />
      {channel ? <ChannelCard place="vendor_approved" /> : null}
    </div>
  );
}

const JOB: Record<string, string> = { upcoming: 'Upcoming', paid: 'Paid', awaiting_payment: 'Waiting for payment' };

function duration(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)} min`;
  return minutes < 2880 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} days`;
}

function Quiet({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">{children}</p>;
}

function Figure({ label, value, href, accent = false }: { label: string; value: string; href: string; accent?: boolean }) {
  return (
    <li>
      <Link href={href} className={cn(homeCard, 'flex h-full flex-col gap-1 p-4 transition hover:border-orange-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 motion-safe:hover:-translate-y-0.5', accent && 'border-orange-500/60')}>
        <span className="text-2xl font-extrabold tabular-nums text-foreground lg:text-3xl">{value}</span>
        <span className="flex items-center gap-2 text-sm text-muted-foreground">{accent ? <span aria-hidden className="size-2 rounded-full bg-orange-500" /> : null}{label}</span>
      </Link>
    </li>
  );
}

function Allowance({ label, text, used, limit, note }: { label: string; text: string; used: number; limit: number; note: string | null }) {
  return (
    <div className="space-y-1.5">
      <p className="flex justify-between gap-3 text-sm"><span className="text-muted-foreground">{label}</span><span className="font-bold tabular-nums text-foreground">{text}</span></p>
      {limit > 0 ? <HomeMeter percent={(used / limit) * 100} label={`${label} used`} /> : null}
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}
