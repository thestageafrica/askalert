'use client';

import Link from 'next/link';
import { leadsUnlocked } from '@askalert/db';
import { Button, cn } from '@askalert/ui';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { usePlanStore } from '../../lib/app/plan-store';
import { useVendorStore } from '../../lib/vendor/vendor-store';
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
  const { planName, check } = usePlanStore();
  const leadAllowance = check('send_whatsapp');
  const unlocked = leadsUnlocked(draft.status);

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

  return (
    <div className="space-y-6">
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

      <VendorStatusPanel />

      {deskError ? (
        <div className="rounded-xl border border-border/60 bg-card px-3 py-3 text-sm" role="alert">
          <p className="font-semibold">{deskError}</p>
          <Button className="mt-2 min-h-11" variant="secondary" onClick={() => void refreshDesk()}>
            Retry stats
          </Button>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
          label="Lead alerts left"
          value={
            leadAllowance.remaining == null ? '—' : String(Math.max(0, leadAllowance.remaining))
          }
          href="/vendor/plan/"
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
                : `${dashboardStats.timeToFirstQuoteMinutes} min`
            }
          />
        </div>
      ) : null}

      {unlocked ? (
        <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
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
              {leads.slice(0, 3).map((lead) => (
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
        <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
          <h2 className="text-sm font-extrabold text-foreground">Leads</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Leads open when you are approved. Until then, keep your profile up to date.
          </p>
        </section>
      )}

      <div className="flex flex-wrap gap-3">
        <Button href="/vendor/services/" className="min-h-11">
          My services
        </Button>
        <Button href="/vendor/quotes/" variant="secondary" className="min-h-11">
          Quotes & Deals
        </Button>
        <Button href="/vendor/availability/" variant="secondary" className="min-h-11">
          Edit availability
        </Button>
        <Button href="/vendor/profile/" variant="ghost">
          Public profile preview
        </Button>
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
