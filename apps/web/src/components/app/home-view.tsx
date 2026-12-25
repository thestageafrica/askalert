'use client';

import Link from 'next/link';
import { CATEGORY_AVAILABILITY_MESSAGE, TRAVEL_TOUR, travelLinks } from '@askalert/catalog';
import { useCatalogVersion } from '../../lib/catalog/catalog-sync';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, Chip, Input, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { CategoryGlyph } from './category-glyph';
import { EmptyState } from './empty-state';
import { StatusPill } from './status-pill';
import { useMockStore } from '../../lib/app/mock-store';
import { usePlanStore } from '../../lib/app/plan-store';
import { useBuyerPlanAllowances } from '../../lib/app/use-buyer-plan-allowances';
import { useAuth } from '../../lib/auth/auth-provider';
import { maskPhoneE164 } from '../../lib/auth/phone';
import {
  buildServiceIndex,
  categorySlugsWithMatch,
  matchingServiceNames,
} from '../../lib/app/service-search';
import { requestHref } from '../../lib/app/static-nav';
import { buyerTileAvailability } from '../../lib/buyer-categories';
import { useCategories } from '../../lib/use-categories';
import { awaitingPayment } from '../../lib/app/awaiting-payment';
import type { AppRequest } from '../../lib/app/types';

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

type AttentionItem = {
  id: string;
  kind: 'confirm_job' | 'quotes_ready' | 'expiring';
  title: string;
  body: string;
  href: string;
  cta: string;
};

function buildAttentionItems(requests: AppRequest[]): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const request of requests) {
    if (
      request.booking &&
      (request.booking.status === 'paid' || request.booking.status === 'completed') &&
      !request.booking.buyerConfirmedAt
    ) {
      items.push({
        id: `confirm_${request.id}`,
        kind: 'confirm_job',
        title: 'Job done — confirm it',
        body: `${request.title} · ${request.booking.vendorName}`,
        href: requestHref(request.id),
        cta: 'Confirm',
      });
    }
    if (request.status === 'quotes_ready' && request.quotes.length > 0) {
      items.push({
        id: `quotes_${request.id}`,
        kind: 'quotes_ready',
        title: `${request.quotes.length} quote${request.quotes.length === 1 ? '' : 's'} ready`,
        body: request.title,
        href: requestHref(request.id),
        cta: 'Compare',
      });
    }
  }
  return items;
}

function isLiveCategory(status: string) {
  return status === 'pilot' || status === 'live';
}

export function HomeView() {
  const searchParams = useSearchParams();
  const { requests, ready: storeReady, latestRequest, notifyInterest, addNotifyInterest } = useMockStore();
  const { planName, refresh: refreshPlan } = usePlanStore();
  const { requestRemaining: planRemaining, requestLimit: planLimit, requestUsed: planUsed } =
    useBuyerPlanAllowances();
  const { profile } = useAuth();
  const { categories: allCategories, loading } = useCategories();
  const [query, setQuery] = useState('');

  useEffect(() => {
    const fromUrl = searchParams.get('q');
    if (fromUrl) {
      setQuery(fromUrl);
    }
  }, [searchParams]);

  // Refresh plan usage from the server each time the home screen mounts,
  // so the card reflects requests created since the last login fetch.
  useEffect(() => {
    void refreshPlan();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const catalogVersion = useCatalogVersion();
  const serviceEntries = useMemo(() => buildServiceIndex(allCategories), [allCategories, catalogVersion]);
  const serviceMatches = useMemo(
    () => categorySlugsWithMatch(serviceEntries, query),
    [serviceEntries, query],
  );

  const categories = allCategories.filter((category) =>
    query.trim()
      ? category.name.toLowerCase().includes(query.trim().toLowerCase()) ||
        serviceMatches.has(category.slug)
      : true,
  );
  const allServicesHref = query.trim()
    ? `/app/services/?q=${encodeURIComponent(query.trim())}`
    : '/app/services/';

  const liveChips = allCategories
    .filter((category) => isLiveCategory(category.status))
    .slice(0, 6);

  const attentionItems = useMemo(() => buildAttentionItems(requests), [requests]);
  const topAttention = attentionItems[0] ?? null;
  const restAttention = attentionItems.slice(1, 4);

  const upcomingBookings = useMemo(
    () =>
      requests.filter(
        (r) =>
          r.booking &&
          r.booking.status !== 'completed' &&
          r.booking.status !== 'cancelled',
      ),
    [requests],
  );

  const recentVendors = useMemo(() => {
    const seen = new Set<string>();
    const vendors: Array<{ alias: string; requestId: string; categoryName: string }> = [];
    for (const r of requests) {
      if (r.booking) {
        const key = r.booking.vendorName;
        if (!seen.has(key)) {
          seen.add(key);
          vendors.push({ alias: r.booking.vendorName, requestId: r.id, categoryName: r.categoryName });
        }
      }
      if (vendors.length >= 3) break;
    }
    return vendors;
  }, [requests]);

  const isNewUser = storeReady && requests.length === 0;

  return (
    <div>
      {/* Mobile header */}
      <div className="lg:hidden">
        <AppHeader
          title="What do you need?"
          subtitle="AskAlert will chase verified vendors in Lagos Nigeria."
          imageSrc="/brand/askalert-images-1.jpg"
          action={
            <Chip className="border-surface/15 bg-navy-900/50 text-surface" statusDot>
              Live
            </Chip>
          }
        />
      </div>

      <div className="space-y-6 pt-2 lg:space-y-10 lg:px-0 lg:pt-2">
        {/* Desktop hero */}
        <section className="relative hidden overflow-hidden rounded-[2rem] border border-border/50 bg-navy-950 px-10 py-12 text-surface shadow-[0_28px_70px_color-mix(in_srgb,var(--navy-950)_22%,transparent)] lg:block">
          <img
            src="/brand/askalert-images-1.jpg"
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-[78%_center]"
            aria-hidden
          />
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-r from-navy-950 from-[0%] via-navy-950/90 via-[48%] to-navy-950/25 to-[92%]"
            aria-hidden
          />
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-r from-navy-950/75 via-transparent to-transparent"
            aria-hidden
          />
          <div
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_45%_55%_at_88%_30%,_var(--glow-orange-strong),_transparent_70%)]"
            aria-hidden
          />
          <div className="relative">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-orange-400">
              Lagos Nigeria · Verified vendors
            </p>
            <h1 className="mt-4 max-w-2xl text-4xl font-extrabold tracking-tight drop-shadow-[0_2px_12px_rgba(0,0,0,0.35)] xl:text-5xl">
              What do you need?
            </h1>
            <p className="mt-3 max-w-xl text-base leading-relaxed text-surface/80">
              AskAlert asks vendors, compares offers, and brings you the best ones.
            </p>
            <div className="mt-7 max-w-xl">
              <Input
                name="category-search-desktop"
                aria-label="Search categories and services"
                placeholder="What do you need?"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="rounded-2xl border-surface/15 bg-surface py-4 text-navy-900 shadow-[0_16px_40px_rgba(0,0,0,0.25)] placeholder:text-navy-900/40"
              />
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              {liveChips.map((category) => (
                <button
                  key={category.slug}
                  type="button"
                  className="rounded-full border border-surface/20 bg-surface/10 px-3.5 py-2 text-xs font-bold text-surface transition duration-200 hover:-translate-y-0.5 hover:border-orange-400/50 hover:bg-orange-500 hover:text-navy-900"
                  onClick={() => setQuery(category.name)}
                >
                  {category.name}
                </button>
              ))}
            </div>
          </div>
        </section>

        <div className="relative -mt-1 lg:hidden">
          <Input
            name="category-search"
            aria-label="Search categories and services"
            placeholder="Try AC repair, plumber, braids"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="rounded-2xl border-border/70 bg-card py-3.5 shadow-[0_10px_28px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]"
          />
        </div>

        {/* New user empty state */}
        {isNewUser ? (
          <section className="overflow-hidden rounded-[1.75rem] border border-orange-500/30 bg-gradient-to-br from-orange-500/10 via-card to-card p-5 shadow-[0_14px_40px_color-mix(in_srgb,var(--orange-500)_8%,transparent)] lg:p-7">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-text">Get started</p>
            <h2 className="mt-2 text-xl font-extrabold tracking-tight text-foreground lg:text-2xl">
              Your first ask is one tap away
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Tell AskAlert what you need. Verified vendors in Lagos Nigeria will be asked on your behalf — you compare offers and choose.
            </p>
            <ul className="mt-4 space-y-2">
              {[
                'Pick a category below',
                'Describe your need in a few words',
                'Vendors are contacted — quotes arrive here',
              ].map((step, i) => (
                <li key={step} className="flex items-start gap-3 text-sm">
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-orange-500 text-[10px] font-extrabold text-navy-900">
                    {i + 1}
                  </span>
                  <span className="text-foreground">{step}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* Needs your attention */}
        {attentionItems.length > 0 ? (
          <section aria-labelledby="attention-heading">
            <h2 id="attention-heading" className="mb-3 text-sm font-bold text-foreground lg:text-base">
              Needs your attention
            </h2>
            {topAttention ? (
              <Link
                href={topAttention.href}
                className={cn(
                  'mb-3 flex items-center justify-between gap-3 overflow-hidden rounded-[1.5rem] border p-4 shadow-sm transition hover:-translate-y-0.5',
                  topAttention.kind === 'confirm_job'
                    ? 'border-green-500/30 bg-gradient-to-br from-green-500/10 via-card to-card'
                    : 'border-orange-500/30 bg-gradient-to-br from-orange-500/10 via-card to-card',
                )}
              >
                <div>
                  <p
                    className={cn(
                      'text-xs font-bold uppercase tracking-wide',
                      topAttention.kind === 'confirm_job' ? 'text-green-700 dark:text-green-400' : 'text-orange-text',
                    )}
                  >
                    {topAttention.title}
                  </p>
                  <p className="mt-0.5 text-sm font-extrabold text-foreground">{topAttention.body}</p>
                </div>
                <span
                  className={cn(
                    'shrink-0 rounded-full px-3 py-1.5 text-xs font-bold',
                    topAttention.kind === 'confirm_job'
                      ? 'bg-green-500 text-white'
                      : 'bg-orange-500 text-navy-900',
                  )}
                >
                  {topAttention.cta}
                </span>
              </Link>
            ) : null}
            {restAttention.length > 0 ? (
              <div className="space-y-2">
                {restAttention.map((item) => (
                  <Link
                    key={item.id}
                    href={item.href}
                    className="flex items-center justify-between gap-3 rounded-[1.25rem] border border-border/60 bg-card px-4 py-3 text-sm transition hover:-translate-y-0.5"
                  >
                    <span className="font-semibold text-foreground">{item.title}</span>
                    <span className="shrink-0 text-xs font-bold text-orange-text">{item.cta} →</span>
                  </Link>
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Latest requests */}
        {latestRequest ? (
          <section aria-labelledby="latest-request-heading">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="latest-request-heading" className="text-sm font-bold text-foreground lg:text-base">
                Your latest requests
              </h2>
              <Link
                href="/app/requests/"
                className="text-sm font-semibold text-orange-text"
              >
                See all
              </Link>
            </div>
            <div className="space-y-3">
              {requests.slice(0, 3).map((request) => (
                <Link
                  key={request.id}
                  href={requestHref(request.id)}
                  className="block overflow-hidden rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-sm transition hover:-translate-y-0.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wide text-orange-text">
                        {request.categoryName}
                      </p>
                      <p className="mt-0.5 text-sm font-extrabold text-foreground">{request.title}</p>
                      {request.payload?.items && request.payload.items.length > 0 ? (
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {request.payload.items.map((i) => i.serviceName).filter(Boolean).join(', ')}
                        </p>
                      ) : null}
                    </div>
                    <StatusPill status={request.status} underReview={request.underReview} awaitingPayment={awaitingPayment(request)} />
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <p className="text-xs text-muted-foreground">
                      {request.quotes.length > 0
                        ? `${request.quotes.length} quote${request.quotes.length === 1 ? '' : 's'}`
                        : 'Asking vendors'}
                    </p>
                    <p className="text-xs text-muted-foreground">{relativeTime(request.createdAt)}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        ) : null}

        {/* Upcoming bookings */}
        {upcomingBookings.length > 0 ? (
          <section aria-labelledby="bookings-heading">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="bookings-heading" className="text-sm font-bold text-foreground lg:text-base">
                Upcoming bookings
              </h2>
              <Link href="/app/bookings/" className="text-sm font-semibold text-orange-text">
                See all
              </Link>
            </div>
            <div className="space-y-3">
              {upcomingBookings.slice(0, 2).map((request) => {
                const booking = request.booking!;
                return (
                  <Link
                    key={request.id}
                    href={requestHref(request.id)}
                    className="flex items-center justify-between gap-3 overflow-hidden rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-sm transition hover:-translate-y-0.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wide text-orange-text">
                        {request.categoryName}
                      </p>
                      <p className="mt-0.5 text-sm font-extrabold text-foreground truncate">{booking.vendorName}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {formatNaira(createMoney(booking.totalMinor))}
                        {booking.slotLabel ? ` · ${booking.slotLabel}` : ''}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-card-muted px-3 py-1 text-xs font-semibold capitalize text-muted-foreground">
                      {booking.status.replace(/_/g, ' ')}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Plan card */}
        {!isNewUser ? (
          <section className="overflow-hidden rounded-[1.75rem] border border-border/60 bg-card p-4 shadow-sm lg:p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-orange-text">{planName}</p>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <p className="text-sm font-extrabold text-foreground">
                    {planRemaining > 0
                      ? `${planRemaining} ask${planRemaining === 1 ? '' : 's'} left`
                      : 'No asks left this month'}
                  </p>
                  {planLimit > 0 ? (
                    <p className="text-xs text-muted-foreground">· {planUsed} / {planLimit} used</p>
                  ) : null}
                </div>
                {planLimit > 0 ? (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border/60">
                    <div
                      className="h-full rounded-full bg-orange-500 transition-all duration-500"
                      style={{ width: `${Math.min(100, planLimit > 0 ? Math.round((planUsed / planLimit) * 100) : 0)}%` }}
                      aria-hidden
                    />
                  </div>
                ) : null}
              </div>
              <Link
                href="/app/plan/"
                className="shrink-0 rounded-full border border-orange-500/30 bg-orange-500/10 px-3.5 py-2 text-xs font-bold text-orange-800 transition hover:bg-orange-500/15"
              >
                View plan
              </Link>
            </div>
          </section>
        ) : null}

        {/* Book again from recent vendors */}
        {recentVendors.length > 0 ? (
          <section aria-labelledby="recent-vendors-heading">
            <h2 id="recent-vendors-heading" className="mb-3 text-sm font-bold text-foreground lg:text-base">
              Book again
            </h2>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {recentVendors.map((vendor) => (
                <Link
                  key={vendor.requestId}
                  href={requestHref(vendor.requestId)}
                  className="flex shrink-0 flex-col items-center gap-2 rounded-[1.4rem] border border-border/60 bg-card p-4 text-center transition hover:-translate-y-0.5"
                  style={{ minWidth: '8rem' }}
                >
                  <span className="flex size-10 items-center justify-center rounded-full bg-navy-950 text-sm font-extrabold text-surface">
                    {vendor.alias.slice(0, 2).toUpperCase()}
                  </span>
                  <p className="text-xs font-extrabold text-foreground">{vendor.alias}</p>
                  <p className="text-[10px] text-muted-foreground">{vendor.categoryName}</p>
                </Link>
              ))}
            </div>
          </section>
        ) : null}

        {travelLinks().length ? (
          <section aria-labelledby="travel-heading">
            <h2 id="travel-heading" className="mb-3 text-sm font-bold text-foreground lg:text-base">
              {TRAVEL_TOUR.name}
            </h2>
            <div className="grid gap-3 lg:grid-cols-3">
              {travelLinks().map((link) => (
                <div key={link.serviceSlug} className="rounded-[1.4rem] border border-border/60 bg-card p-4">
                  <p className="text-sm font-extrabold text-foreground">{link.name}</p>
                  <Button href={`/app/new/${link.categorySlug}/?linked=${link.serviceSlug}`} className="mt-3 w-full">
                    Start ask
                  </Button>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section aria-labelledby="categories-heading">
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h2 id="categories-heading" className="text-sm font-bold text-foreground lg:text-base">
                Categories
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">Live now and coming soon</p>
            </div>
            <Link
              href={allServicesHref}
              className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-orange-text"
            >
              See All Services
            </Link>
          </div>

          {loading ? (
            <div
              className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4"
              aria-busy="true"
              aria-label="Loading categories"
            >
              {[0, 1, 2, 3, 4, 5].map((slot) => (
                <div
                  key={slot}
                  className="min-h-44 animate-pulse rounded-[1.4rem] border border-border/60 bg-card-muted/80"
                />
              ))}
            </div>
          ) : categories.length === 0 ? (
            <EmptyState
              title="No matches"
              description="Try another word, or clear search to see live categories."
              action={
                <Button variant="secondary" onClick={() => setQuery('')}>
                  Clear search
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4 lg:gap-4">
              {categories.map((category) => {
                const live = isLiveCategory(category.status);
                const watching = notifyInterest.includes(category.slug);
                const matchedServices = query.trim()
                  ? matchingServiceNames(serviceEntries, query, category.slug, 2)
                  : [];
                return (
                  <div
                    key={category.slug}
                    className={cn(
                      'relative flex min-h-44 flex-col overflow-hidden rounded-[1.4rem] p-4 transition',
                      live
                        ? 'border border-border/60 bg-card shadow-[0_12px_30px_color-mix(in_srgb,var(--navy-950)_7%,transparent)] hover:-translate-y-0.5'
                        : 'border border-dashed border-border bg-card-muted/80',
                    )}
                  >
                    {live ? (
                      <div
                        className="pointer-events-none absolute -right-6 -top-6 size-20 rounded-full bg-orange-500/10"
                        aria-hidden
                      />
                    ) : null}
                    <CategoryGlyph slug={category.slug} live={live} />
                    <p className="relative mt-3 text-sm font-extrabold text-foreground">
                      {category.name}
                    </p>
                    <p className="relative mt-1 text-xs text-muted-foreground">
                      {matchedServices.length > 0
                        ? `Has ${matchedServices.join(', ')}`
                        : (CATEGORY_AVAILABILITY_MESSAGE[buyerTileAvailability(category.status)] ??
                          (live ? 'Live in Lagos Nigeria' : 'Coming soon'))}
                    </p>
                    <div className="relative mt-auto pt-4">
                      {live ? (
                        <Button href={`/app/new/${category.slug}`} className="w-full">
                          Start ask
                        </Button>
                      ) : (
                        <Button
                          variant="secondary"
                          className="w-full"
                          onClick={() => addNotifyInterest(category.slug)}
                          disabled={watching}
                        >
                          {watching ? 'We’ll notify you' : 'Notify me'}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Trust / how verification works — mobile + desktop */}
        <section className="overflow-hidden rounded-[1.75rem] border border-border/60 bg-card p-5 shadow-sm lg:hidden">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-orange-text">How it works</p>
          <ul className="mt-3 space-y-3">
            {[
              { icon: '✓', label: 'Verified vendors', body: 'Each vendor passes identity and service checks before they quote.' },
              { icon: '⚖', label: 'Compare offers', body: 'Price, rating, and response time shown side by side.' },
              { icon: '🔒', label: 'Your number is private', body: 'Contact details are only shared after you book.' },
            ].map((item) => (
              <li key={item.label} className="flex items-start gap-3">
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-orange-500/10 text-xs text-orange-text">
                  {item.icon}
                </span>
                <div>
                  <p className="text-sm font-bold text-foreground">{item.label}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{item.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="hidden gap-5 lg:grid lg:grid-cols-3">
          {[
            { title: 'Verified', body: 'Vendors are checked before they quote.' },
            { title: 'Fair quotes', body: 'Compare offers before you choose.' },
            { title: 'Private', body: 'Your number stays off public listings.' },
          ].map((item) => (
            <div
              key={item.title}
              className="rounded-[1.5rem] border border-border/60 bg-card p-6 shadow-[0_12px_32px_color-mix(in_srgb,var(--navy-950)_6%,transparent)] transition duration-200 hover:-translate-y-0.5"
            >
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-orange-text">
                {item.title}
              </p>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </section>

        <section className="hidden overflow-hidden rounded-[1.75rem] border border-border/60 bg-card p-8 shadow-[0_12px_32px_color-mix(in_srgb,var(--navy-950)_6%,transparent)] lg:block">
          <h2 className="text-xl font-extrabold tracking-tight text-foreground">How it works</h2>
          <ol className="mt-5 grid gap-4 md:grid-cols-3">
            {[
              'Tell AskAlert what you need.',
              'We ask verified vendors and compare offers.',
              'You choose the offer that fits.',
            ].map((step, index) => (
              <li
                key={step}
                className="rounded-2xl border border-border/50 bg-surface-subtle p-5 transition duration-200 hover:border-orange-500/30"
              >
                <p className="text-xs font-bold uppercase tracking-wide text-orange-text">
                  Step {index + 1}
                </p>
                <p className="mt-2 text-sm font-semibold leading-relaxed text-foreground">{step}</p>
              </li>
            ))}
          </ol>
        </section>

        <div className="flex flex-wrap items-center justify-center gap-2 pb-2 text-center text-xs text-muted-foreground lg:hidden">
          {profile?.phoneE164 ? (
            <>
              <span>{maskPhoneE164(profile.phoneE164)}</span>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[11px] font-bold',
                  profile.phoneVerifiedAt
                    ? 'bg-orange-500/15 text-orange-text'
                    : 'bg-muted text-muted-foreground',
                )}
              >
                {profile.phoneVerifiedAt ? 'Verified' : 'Not verified'}
              </span>
            </>
          ) : (
            <Link href="/app/account/" className="font-semibold text-orange-text underline underline-offset-2">
              Add your WhatsApp number
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
