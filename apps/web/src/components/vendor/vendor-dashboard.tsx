'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { leadsUnlocked } from '@askalert/db';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, cn } from '@askalert/ui';
import { usePlanStore } from '../../lib/app/plan-store';
import { useUnreadTotal } from '../../lib/app/use-unread-total';
import { authClient } from '../../lib/auth/supabase-auth';
import { visitTime } from '../../lib/readable';
import { earningTotals } from '../../lib/vendor/earnings-remote';
import { vendorStep } from '../../lib/vendor/next-step';
import { useVendorPlanAllowances } from '../../lib/vendor/use-vendor-plan-allowances';
import { getVendorBankState } from '../../lib/vendor/vendor-bank-remote';
import { leadPill } from '../../lib/vendor/vendor-desk';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { bookingHref, doNext, leadHref, leadsToAnswer, upcomingJobs, type DoNext } from '../../lib/vendor/vendor-work';
import { FromAskAlert } from '../app/blog-parts';
import { ChannelCard } from '../app/channel-card';
import { HomeHeading, HomeHero, HomeMeter, greeting, homeCard, homeRow } from '../app/home-parts';
import { HomeSlot } from '../app/home-slot';
import { Pill } from '../app/job-pill';
import { PlugBanner } from '../app/plug-parts';
import { WhatsAppWindowCard } from '../app/whatsapp-window';
import { ClubHomeEntry } from '../club/home-entry';
import { InviteColleagues } from './invite-colleagues';
import { useEarnings } from './use-earnings';
import { VendorStatusPanel } from './vendor-status-panel';

export function VendorDashboard() {
  const { draft, leads, bookings, dashboardStats, deskError, refreshDesk, isOnboardingComplete, ready, usingMockFallback, leadsState, bookingsState } = useVendorStore();
  const { planName, ready: planReady } = usePlanStore();
  const { leadRemaining, leadLimit } = useVendorPlanAllowances();
  const { rows: earnings, reload: reloadEarnings } = useEarnings();
  const unlocked = leadsUnlocked(draft.status);
  const unread = useUnreadTotal('vendor');
  const [channel, setChannel] = useState(false);
  // The payout account is confirmed on the server (name checked), not typed into the draft.
  const [bankConfirmed, setBankConfirmed] = useState(false);
  useEffect(() => {
    const client = authClient();
    if (!client) return;
    void getVendorBankState(client).then((r) => {
      if (r.ok) setBankConfirmed(Boolean(r.data.account));
    });
  }, []);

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

  const now = Date.now();
  const answer = leadsToAnswer(leads);
  const jobs = upcomingJobs(bookings, now);
  const next = unlocked ? doNext(leads, bookings, unread, now) : [];
  const quotesSent = dashboardStats?.quotesSent;
  const totals = earnings ? earningTotals(earnings, now) : null;
  const money = (minor: number | undefined) => (minor === undefined ? '—' : formatNaira(createMoney(minor)));
  const count = (known: boolean, n: number | undefined) => (known && n !== undefined ? String(n) : '—');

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
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 text-base font-bold text-surface">{greeting(new Date().getHours())}, {displayName}</p>
          <p className="flex shrink-0 flex-col items-end gap-1 text-xs font-bold">
            <span className={cn('rounded-full border px-3 py-1', draft.status === 'approved' ? 'border-success text-success' : 'border-surface/25 text-surface')}>{verificationLabel}</span>
            {usingMockFallback ? <span className="rounded-full border border-surface/25 px-3 py-1">Demo mode</span> : null}
          </p>
        </div>
        {unlocked ? (
          <div className="mt-5">
            <h1 className="text-sm font-semibold text-surface/85">Waiting to be paid out</h1>
            <p className="mt-1 text-4xl font-extrabold tabular-nums tracking-tight text-surface">{money(totals?.waitingMinor)}</p>
            {earnings === null ? (
              <p className="flex min-h-11 items-center gap-2 text-sm text-surface/85">Could not load your earnings. <button type="button" onClick={() => void reloadEarnings()} className="min-h-11 font-bold text-orange-400 underline underline-offset-4">Try again</button></p>
            ) : <p className="mt-1 text-sm font-semibold text-surface/85">{money(totals?.monthMinor)} paid this month</p>}
          </div>
        ) : (
          <div className="mt-4">
            <h1 className="max-w-2xl text-balance text-2xl font-extrabold tracking-tight lg:text-4xl">Finish your profile to open leads</h1>
            <Button href="/vendor/profile/" className="mt-4">Finish profile to get approved</Button>
          </div>
        )}
      </HomeHero>

      <VendorStatusPanel />

      {deskError ? (
        <div className={cn(homeCard, 'p-4 text-sm')} role="alert">
          <p className="font-semibold">{deskError}</p>
          <Button className="mt-2" variant="secondary" onClick={() => void refreshDesk()}>Try again</Button>
        </div>
      ) : null}

      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <Figure label="Leads to answer" value={unlocked ? count(leadsState === 'ready', answer.length) : 'Locked'} href="/vendor/leads/" accent={answer.length > 0} />
        <Figure label="Unread messages" value={unlocked ? String(unread) : '—'} href="/vendor/chat/" accent={unread > 0} />
        <Figure label="Upcoming jobs" value={count(bookingsState === 'ready', jobs.length)} href="/vendor/bookings/" />
        <Figure label="Quotes sent" value={unlocked ? count(true, quotesSent) : '—'} href="/vendor/quotes/" />
      </ul>

      <WhatsAppWindowCard side="vendor" onChannel={setChannel} />

      {next.length > 0 ? (
        <section aria-labelledby="next-heading">
          <HomeHeading id="next-heading" title="Do next" />
          <ul className={cn(homeCard, 'divide-y divide-border/60 px-4')}>
            {next.map((row) => (
              <li key={row.id}>
                <Link href={row.href} className="flex min-h-16 items-center gap-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
                  <NextIcon kind={row.kind} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-extrabold text-foreground">{row.title}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{row.reason}</span>
                  </span>
                  <span aria-hidden className="text-lg text-muted-foreground">›</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : unlocked && leadsState === 'ready' && bookingsState === 'ready' ? <Quiet>You are all caught up</Quiet> : null}

      <section aria-labelledby="leads-heading">
        <HomeHeading id="leads-heading" title="Leads to answer" href={unlocked ? '/vendor/leads/' : undefined} />
        {!unlocked ? <Quiet>Leads open once your account is approved.</Quiet>
          : leadsState === 'loading' ? <Rows label="Loading your leads" />
          : answer.length === 0 ? <Quiet>No lead is waiting for you.</Quiet> : (
          <ul className="space-y-2">
            {answer.slice(0, 4).map((lead) => {
              const pill = leadPill(lead, now);
              return (
                <li key={lead.id}>
                  <Link href={leadHref(lead.id)} className={homeRow}>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-extrabold text-foreground">{lead.title}</span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">{[lead.categoryName === lead.title ? null : lead.categoryName, lead.area ?? 'Area not given'].filter(Boolean).join(' · ')}</span>
                    </span>
                    <Pill tone={pill.tone}>{pill.label}</Pill>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="jobs-heading">
        <HomeHeading id="jobs-heading" title="Upcoming jobs" href="/vendor/bookings/" />
        {bookingsState === 'loading' ? <Rows label="Loading your jobs" /> : jobs.length === 0 ? <Quiet>No job is booked yet.</Quiet> : (
          <ul className="space-y-2">
            {jobs.slice(0, 4).map((job) => {
              const step = vendorStep(job);
              const place = [job.area, visitTime(job.visitAt) ?? 'Visit time not set yet'].filter(Boolean).join(' · ');
              return (
                <li key={job.id}>
                  <Link href={bookingHref(job)} className={homeRow}>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-extrabold text-foreground">{job.title}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{place}{job.amountMinor > 0 && job.kind !== 'inspection' ? ` · ${formatNaira(createMoney(job.amountMinor))}` : ''}</span>
                    </span>
                    <Pill tone={step?.tone ?? 'quiet'} className="max-w-[45%] text-center">{step?.label ?? 'Open'}</Pill>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {dashboardStats && unlocked && dashboardStats.quotesSent > 0 ? (
        <section aria-labelledby="results-heading">
          <HomeHeading id="results-heading" title="How you are doing" />
          <dl className={cn(homeCard, 'grid grid-cols-2 divide-x divide-border/60 py-4 text-center')}>
            {([['Leads opened', dashboardStats.responseRate], ['Quotes accepted', dashboardStats.acceptanceRate]] as const).map(([label, share]) => (
              <div key={label} className="flex flex-col-reverse px-2"><dt className="mt-1 text-xs text-muted-foreground">{label}</dt><dd className="text-xl font-extrabold tabular-nums text-foreground">{Math.round(share * 100)}%</dd></div>
            ))}
          </dl>
        </section>
      ) : null}

      {unlocked ? (
        <Link href="/vendor/earnings/" className={homeRow}>
          <span className="text-sm font-extrabold text-foreground">Earnings<span className="mt-0.5 block text-xs font-normal text-muted-foreground">{money(totals?.paidMinor)} paid out so far</span></span>
          <span className="shrink-0 text-sm font-bold text-orange-text">See payouts</span>
        </Link>
      ) : null}

      {planReady ? (
        <div className={cn(homeCard, 'px-4 pb-3')}>
          <p className="flex min-h-11 items-center justify-between gap-3 pb-2 pt-3 text-sm">
            <span className="min-w-0 text-muted-foreground"><b className="block font-extrabold text-foreground">{planName}</b>{leadLimit > 0 ? `Lead alerts ${leadRemaining} of ${leadLimit} left` : null}</span>
            <Link href="/vendor/plan/" className="inline-flex min-h-11 shrink-0 items-center font-bold text-orange-text">View plan</Link>
          </p>
          {leadLimit > 0 ? <HomeMeter percent={(leadRemaining / leadLimit) * 100} label="Lead alerts left" /> : null}
          <p className="mt-2 text-xs text-muted-foreground">Lead alerts are WhatsApp messages about new leads.</p>
        </div>
      ) : <div className="h-24 rounded-3xl bg-border/50 motion-safe:animate-pulse" aria-busy="true" />}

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

      {unlocked ? <HomeSlot id="vendor-invite"><InviteColleagues /></HomeSlot> : null}
      <HomeSlot id="vendor-plug"><PlugBanner mode="vendor" /></HomeSlot>
      <HomeSlot id="vendor-club"><ClubHomeEntry side="export" /></HomeSlot>
      <FromAskAlert mode="vendor" />
      {channel ? <ChannelCard place="vendor_approved" /> : null}
    </div>
  );
}

function Quiet({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">{children}</p>;
}

function Rows({ label }: { label: string }) {
  return <ul aria-busy="true" aria-label={label} className="space-y-2">{[1, 2].map((n) => <li key={n} className="h-16 rounded-2xl bg-border/50 motion-safe:animate-pulse" />)}</ul>;
}

const ICON: Record<DoNext['kind'], string> = {
  visit: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
  job: 'M20 6 9 17l-5-5',
  lead: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z',
  chat: 'M4 5h16v11H9l-5 4V5Z',
};

function NextIcon({ kind }: { kind: DoNext['kind'] }) {
  return (
    <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-orange-500/15 text-orange-text">
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={ICON[kind]} /></svg>
    </span>
  );
}

function Figure({ label, value, href, accent = false }: { label: string; value: string; href: string; accent?: boolean }) {
  return (
    <li>
      <Link href={href} className={cn(homeCard, 'flex h-full flex-col gap-1 p-4 transition hover:border-orange-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', accent && 'border-2 border-orange-500')}>
        <span className="text-2xl font-extrabold tabular-nums text-foreground lg:text-3xl">{value}</span>
        <span className="text-sm text-muted-foreground">{label}</span>
      </Link>
    </li>
  );
}
