'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { leadsUnlocked } from '@askalert/db';
import { Button, cn } from '@askalert/ui';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { usePlanStore } from '../../lib/app/plan-store';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { useVendorPlanAllowances } from '../../lib/vendor/use-vendor-plan-allowances';
import { VendorStatusPanel } from './vendor-status-panel';
import { askSummaryShortTitle } from '../../lib/format-ask-summary';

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

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

function budgetBand(minor: number): string {
  const naira = minor / 100;
  if (naira < 10_000) return '< ₦10k';
  if (naira < 50_000) return '₦10k–50k';
  if (naira < 200_000) return '₦50k–200k';
  if (naira < 500_000) return '₦200k–500k';
  return '₦500k+';
}

type AvailabilityStatus = 'available' | 'busy' | 'away';

const AVAILABILITY_OPTIONS: { value: AvailabilityStatus; label: string }[] = [
  { value: 'available', label: 'Available now' },
  { value: 'busy', label: 'Busy' },
  { value: 'away', label: 'Away' },
];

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
  const { chatRemaining, chatLimit, chatLabel, leadRemaining, leadLimit, leadLabel } =
    useVendorPlanAllowances();
  const unlocked = leadsUnlocked(draft.status);
  const [availability, setAvailability] = useState<AvailabilityStatus>('available');

  const needsReply = useMemo(
    () =>
      leads
        .filter((lead) => lead.status === 'new' || lead.status === 'questioned' || lead.unread)
        .slice(0, 4),
    [leads],
  );

  const upcomingBookings = useMemo(
    () =>
      bookings
        .filter((b) => b.status === 'upcoming' || b.status === 'awaiting_payment' || b.status === 'paid')
        .slice(0, 4),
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
    nextActionLabel = `Reply to new lead`;
  } else if (openCount > 0) {
    nextActionLabel = `Open leads (${openCount})`;
  }

  const verificationLabel = (() => {
    if (draft.status === 'approved') return 'ID checked';
    if (draft.status === 'pending_review') return 'Pending review';
    return 'Verification pending';
  })();

  const verificationTone =
    draft.status === 'approved'
      ? 'text-success'
      : draft.status === 'pending_review'
        ? 'text-orange-text'
        : 'text-muted-foreground';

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
      done: Boolean(draft.payout.accountNumber?.trim()),
      href: '/vendor/onboarding/?step=payout',
    },
  ];
  const doneCount = profileChecklist.filter((c) => c.done).length;
  const strengthPct = Math.round((doneCount / profileChecklist.length) * 100);

  const displayName = draft.displayName || 'Vendor';

  return (
    <div className="space-y-5">
      {/* ── a. Greeting + status ── */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">
            {greeting()},
          </p>
          <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight text-foreground">
            {displayName}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className={cn('text-xs font-semibold', verificationTone)}>
              {verificationLabel}
            </span>
            {usingMockFallback ? (
              <span className="rounded-full border border-border/60 px-2 py-0.5 text-[10px] font-bold uppercase text-muted-foreground">
                Demo mode
              </span>
            ) : null}
          </div>
        </div>

        {/* Availability toggle */}
        {unlocked ? (
          <div className="flex items-center gap-1 rounded-full border border-border/60 bg-card p-1">
            {AVAILABILITY_OPTIONS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                className={cn(
                  'min-h-8 rounded-full px-3 text-xs font-bold transition',
                  availability === value
                    ? value === 'available'
                      ? 'bg-success/15 text-success'
                      : value === 'busy'
                        ? 'bg-orange-500/15 text-orange-700'
                        : 'bg-card-muted text-muted-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
                onClick={() => setAvailability(value)}
                aria-pressed={availability === value}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <VendorStatusPanel />

      {deskError ? (
        <div className="rounded-xl border border-border/60 bg-card px-3 py-3 text-sm" role="alert">
          <p className="font-semibold">{deskError}</p>
          <Button className="mt-2 min-h-11" variant="secondary" onClick={() => void refreshDesk()}>
            Retry
          </Button>
        </div>
      ) : null}

      {/* ── b. Next action card ── */}
      <section className="rounded-[1.5rem] border border-orange-500/35 bg-gradient-to-br from-orange-500/10 to-card p-5 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Next action</p>
        <p className="mt-1 text-base font-extrabold text-foreground">
          {needsReply.length > 0
            ? `${needsReply.length} lead${needsReply.length === 1 ? '' : 's'} waiting for your reply`
            : openCount > 0
              ? `${openCount} open lead${openCount === 1 ? '' : 's'} available`
              : unlocked
                ? 'All caught up — keep your profile updated'
                : 'Complete your profile to unlock leads'}
        </p>
        <Button href={nextActionHref} className="mt-4 min-h-11">
          {nextActionLabel}
        </Button>
      </section>

      {/* ── c. KPI cards ── */}
      <div className="grid grid-cols-2 gap-3">
        <KpiCard
          label="Open leads"
          value={unlocked ? String(openCount) : 'Locked'}
          href="/vendor/leads/"
          accent={openCount > 0}
        />
        <KpiCard
          label="Quotes sent"
          value={unlocked ? String(quotesSent) : '—'}
          href="/vendor/quotes/"
        />
        <KpiCard
          label="Unread chats"
          value={unlocked ? String(0) : '—'}
          href="/vendor/chat/"
          accent={false}
        />
        <KpiCard
          label="Upcoming"
          value={String(upcomingBookings.length)}
          href="/vendor/bookings/"
        />
      </div>

      {/* Stats row (approval only) */}
      {dashboardStats && unlocked ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <StatLine label="Response rate" value={`${Math.round(dashboardStats.responseRate * 100)}%`} />
          <StatLine label="Acceptance rate" value={`${Math.round(dashboardStats.acceptanceRate * 100)}%`} />
          <StatLine
            label="Time to quote"
            value={
              dashboardStats.timeToFirstQuoteMinutes == null
                ? '—'
                : `${Math.round(dashboardStats.timeToFirstQuoteMinutes)} min`
            }
          />
        </div>
      ) : null}

      {/* ── d. Leads needing reply ── */}
      {unlocked ? (
        <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-extrabold text-foreground">Leads needing reply</h2>
            <Link href="/vendor/leads/" className="text-sm font-bold text-orange-text">
              See all
            </Link>
          </div>
          {needsReply.length === 0 ? (
            <div className="mt-4 flex flex-col items-start gap-2">
              <p className="text-sm text-muted-foreground">All caught up! No leads waiting for a reply.</p>
            </div>
          ) : (
            <ul className="mt-4 space-y-2">
              {needsReply.map((lead) => (
                <li key={lead.id}>
                  <Link
                    href={`/vendor/leads/?lead=${encodeURIComponent(lead.id)}`}
                    className="flex min-h-[3.5rem] items-center gap-3 rounded-2xl border border-border/60 px-4 py-3 transition hover:border-orange-500/40"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-extrabold text-foreground">
                        {askSummaryShortTitle(lead.summary, lead.categoryName || lead.title)}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {lead.area}
                        {lead.budgetMinor > 0 ? ` · ${budgetBand(lead.budgetMinor)}` : ''}
                        {lead.createdAt ? ` · ${timeAgo(lead.createdAt)}` : ''}
                      </p>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                        lead.status === 'new' || lead.unread
                          ? 'bg-orange-500 text-navy-900'
                          : 'bg-card-muted text-muted-foreground',
                      )}
                    >
                      {lead.status === 'new' ? 'New' : lead.unread ? 'Unread' : lead.status}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
          <h2 className="text-sm font-extrabold text-foreground">Leads</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Leads open once your account is approved. Keep your profile up to date in the meantime.
          </p>
          <Button href="/vendor/profile/" variant="secondary" className="mt-3 min-h-11">
            Go to Profile
          </Button>
        </section>
      )}

      {/* ── e. Today: bookings ── */}
      <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-extrabold text-foreground">Today &amp; upcoming</h2>
          <Link href="/vendor/bookings/" className="text-sm font-bold text-orange-text">
            All bookings
          </Link>
        </div>
        {upcomingBookings.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">No upcoming bookings.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {upcomingBookings.map((booking) => (
              <li key={booking.id}>
                <Link
                  href="/vendor/bookings/"
                  className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-2.5 transition hover:border-orange-500/30"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-foreground">{booking.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {booking.scheduledAt
                        ? new Date(booking.scheduledAt).toLocaleString('en-NG', {
                            weekday: 'short',
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : booking.when}{' '}
                      · {formatNaira(createMoney(booking.amountMinor))}
                    </p>
                  </div>
                  <BookingStatusPill status={booking.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── f. Earnings snapshot ── */}
      <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-extrabold text-foreground">Earnings</h2>
          <Link href="/vendor/earnings/" className="text-sm font-bold text-orange-text">
            View all
          </Link>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-card-muted px-4 py-3">
            <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">This month</p>
            <p className="mt-1 text-lg font-extrabold text-foreground">—</p>
            <p className="text-xs text-muted-foreground">No earnings yet</p>
          </div>
          <div className="rounded-xl bg-card-muted px-4 py-3">
            <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Pending payout</p>
            <p className="mt-1 text-lg font-extrabold text-foreground">—</p>
            <p className="text-xs text-muted-foreground">Nothing pending</p>
          </div>
        </div>
      </section>

      {/* ── g. Plan card ── */}
      {planReady ? (
        <section className="overflow-hidden rounded-[1.5rem] border border-orange-500/25 bg-orange-500/8">
          <Link
            href="/vendor/plan/"
            className="flex items-center justify-between gap-3 px-5 py-4 transition hover:bg-orange-500/12"
          >
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-widest text-orange-400">Your plan</p>
              <p className="mt-0.5 text-sm font-extrabold text-foreground">{planName}</p>
            </div>
            <span className="text-xs font-bold text-orange-text">Upgrade</span>
          </Link>
          <div className="grid grid-cols-2 divide-x divide-border/40 border-t border-border/40">
            <PlanAllowanceTile label="Chat messages" remaining={chatRemaining} limit={chatLimit} label2={chatLabel} />
            <PlanAllowanceTile label="Lead alerts" remaining={leadRemaining} limit={leadLimit} label2={leadLabel} />
          </div>
        </section>
      ) : (
        <div className="h-24 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />
      )}

      {/* ── h. Profile strength ── */}
      <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-extrabold text-foreground">Profile strength</h2>
          <span
            className={cn(
              'text-sm font-extrabold tabular-nums',
              strengthPct === 100 ? 'text-success' : strengthPct >= 70 ? 'text-orange-text' : 'text-muted-foreground',
            )}
          >
            {strengthPct}%
          </span>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-card-muted">
          <div
            className={cn(
              'h-full rounded-full transition-all',
              strengthPct === 100 ? 'bg-success' : 'bg-orange-500',
            )}
            style={{ width: `${strengthPct}%` }}
            role="progressbar"
            aria-valuenow={strengthPct}
            aria-valuemin={0}
            aria-valuemax={100}
          />
        </div>
        <ul className="mt-4 space-y-1">
          {profileChecklist.map((item) => (
            <li key={item.label}>
              <Link
                href={item.href}
                className="flex min-h-10 items-center gap-3 rounded-xl px-2 py-1.5 transition hover:bg-card-muted"
              >
                <span
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded-full text-[10px]',
                    item.done ? 'bg-success/15 text-success' : 'bg-card-muted text-muted-foreground',
                  )}
                  aria-hidden
                >
                  {item.done ? '✓' : '○'}
                </span>
                <span className={cn('text-sm font-semibold', item.done ? 'text-muted-foreground line-through' : 'text-foreground')}>
                  {item.label}
                </span>
                {!item.done ? (
                  <span className="ml-auto text-xs font-bold text-orange-text">Add</span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* ── i. Reputation ── */}
      <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
        <h2 className="text-sm font-extrabold text-foreground">Reputation</h2>
        {dashboardStats ? (
          <div className="mt-3 grid grid-cols-3 gap-3">
            <ReputationTile label="Response rate" value={`${Math.round(dashboardStats.responseRate * 100)}%`} />
            <ReputationTile label="Completion rate" value={`${Math.round(dashboardStats.acceptanceRate * 100)}%`} />
            <ReputationTile label="Reviews" value="0" />
          </div>
        ) : (
          <div className="mt-3">
            <p className="text-sm text-muted-foreground">
              Complete your first booking to start building your reputation.
            </p>
            <Button href="/vendor/leads/" variant="secondary" className="mt-3 min-h-11">
              View leads
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

function KpiCard({
  label,
  value,
  href,
  accent = false,
}: {
  label: string;
  value: string;
  href: string;
  accent?: boolean;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'rounded-[1.35rem] border p-4 shadow-sm transition hover:-translate-y-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-500',
        accent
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

function PlanAllowanceTile({
  label,
  remaining,
  limit,
  label2,
}: {
  label: string;
  remaining: number;
  limit: number;
  label2: string;
}) {
  const pct = limit > 0 ? Math.round(((limit - remaining) / limit) * 100) : 0;
  return (
    <div className="px-5 py-3">
      <p className="text-[10px] text-muted-foreground">{label}</p>
      <p
        className={cn(
          'mt-0.5 text-sm font-bold tabular-nums',
          pct >= 100 ? 'text-warning' : pct >= 80 ? 'text-orange-400' : 'text-foreground',
        )}
        aria-label={label2}
      >
        {remaining} <span className="font-normal text-muted-foreground">of {limit} left</span>
      </p>
    </div>
  );
}

function ReputationTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-card-muted px-3 py-2.5">
      <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-extrabold text-foreground">{value}</p>
    </div>
  );
}

function BookingStatusPill({ status }: { status: string }) {
  const styles: Record<string, string> = {
    upcoming: 'bg-orange-500/12 text-orange-700',
    paid: 'bg-success/12 text-success',
    awaiting_payment: 'bg-warning/12 text-warning',
  };
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase',
        styles[status] ?? 'bg-card-muted text-muted-foreground',
      )}
    >
      {status.replace('_', ' ')}
    </span>
  );
}
