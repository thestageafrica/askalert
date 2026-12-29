'use client';

import Link from 'next/link';
import { CATEGORY_AVAILABILITY_MESSAGE, TRAVEL_TOUR, travelLinks } from '@askalert/catalog';
import { useCatalogVersion } from '../../lib/catalog/catalog-sync';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { useEffect, useMemo } from 'react';
import { Button, Input, cn, useKeptText } from '@askalert/ui';
import { ClubHomeEntry } from '../club/home-entry';
import { PlugBanner } from './plug-parts';
import { HomeHeading, HomeHero, HomeMeter, greeting, homeCard, homeRow } from './home-parts';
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
  kind: 'confirm_job' | 'quotes_ready';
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
        title: 'Is the job done? Confirm it',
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
  const { requests, ready: storeReady, latestRequest, notifyInterest, addNotifyInterest } = useMockStore();
  const { planName, refresh: refreshPlan } = usePlanStore();
  const { requestRemaining: planRemaining, requestLimit: planLimit, requestUsed: planUsed } =
    useBuyerPlanAllowances();
  const { profile } = useAuth();
  const { categories: allCategories, loading } = useCategories();
  const [query, setQuery] = useKeptText('service-search');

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

  const searching = query.trim().length > 0;
  const categories = allCategories.filter((category) =>
    searching
      ? category.name.toLowerCase().includes(query.trim().toLowerCase()) ||
        serviceMatches.has(category.slug)
      : true,
  );

  const liveChips = allCategories
    .filter((category) => isLiveCategory(category.status))
    .slice(0, 8);

  const attentionItems = useMemo(() => buildAttentionItems(requests), [requests]);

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
  const showPlan = storeReady && !isNewUser;
  const firstName = profile?.displayName?.trim().split(/\s+/)[0];
  const live = categories.filter((category) => isLiveCategory(category.status));
  const later = categories.filter((category) => !isLiveCategory(category.status));
  const travel = travelLinks();

  const categorySection = (
    <section aria-labelledby="categories-heading">
      <HomeHeading id="categories-heading" title={searching ? 'Search results' : 'Categories'} note={searching ? undefined : 'Choose one to start an ask'} href="/app/services/" link="See all services" />
      {loading ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 lg:gap-4" aria-busy="true" aria-label="Loading categories">
          {[0, 1, 2, 3, 4, 5].map((slot) => <div key={slot} className="min-h-36 rounded-3xl bg-card-muted motion-safe:animate-pulse" />)}
        </div>
      ) : categories.length === 0 ? (
        <EmptyState title="No matches" description="Try another word, or clear the search to see every category." action={<Button variant="secondary" onClick={() => setQuery('')}>Clear search</Button>} />
      ) : (
        <div className="space-y-5">
          {live.length ? (
            <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 lg:gap-4">
              {live.map((category) => {
                const matched = searching ? matchingServiceNames(serviceEntries, query, category.slug, 2) : [];
                return (
                  <li key={category.slug}>
                    <Link href={`/app/new/${category.slug}/`} className={cn(homeCard, 'group flex h-full min-h-36 flex-col p-4 transition hover:border-orange-500/50 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 motion-safe:hover:-translate-y-0.5')}>
                      <span className="flex items-start justify-between gap-2">
                        <CategoryGlyph slug={category.slug} live />
                        <span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-orange-500/15 text-orange-text transition group-hover:bg-orange-500 group-hover:text-navy-900">
                          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                        </span>
                      </span>
                      <span className="mt-auto pt-4 text-sm font-extrabold leading-snug text-foreground lg:text-base">{category.name}</span>
                      <span className="mt-1 text-xs text-muted-foreground">{matched.length ? `Has ${matched.join(', ')}` : (CATEGORY_AVAILABILITY_MESSAGE[buyerTileAvailability(category.status)] ?? 'Live in Lagos')}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {later.length ? (
            <div>
              <h3 className="mb-2 text-sm font-bold text-foreground">Coming soon</h3>
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {later.map((category) => {
                  const watching = notifyInterest.includes(category.slug);
                  return (
                    <li key={category.slug} className="flex items-center gap-3 rounded-2xl border border-dashed border-border px-3 py-2">
                      <CategoryGlyph slug={category.slug} />
                      <span className="min-w-0 flex-1 text-sm font-bold text-foreground">{category.name}</span>
                      <button type="button" disabled={watching} aria-label={watching ? `We will tell you when ${category.name} opens` : `Tell me when ${category.name} opens`} onClick={() => addNotifyInterest(category.slug)}
                        className="min-h-11 shrink-0 rounded-full px-3 text-sm font-bold text-orange-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 disabled:text-muted-foreground">
                        {watching ? 'We’ll tell you' : 'Tell me'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );

  return (
    <div className="space-y-7 lg:space-y-10">
      <HomeHero image="/brand/askalert-images-1.jpg" className="-mx-4 rounded-b-3xl px-4 pb-5 pt-6 lg:mx-0 lg:rounded-3xl lg:px-10 lg:py-12">
        <p className="text-sm font-semibold text-surface/85">{greeting(new Date().getHours())}{firstName ? `, ${firstName}` : ''}</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight lg:mt-2 lg:text-5xl">What do you need?</h1>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-surface/85 lg:text-base">AskAlert asks verified vendors in Lagos, compares their offers, and brings you the best ones.</p>
        <div className="mt-5 max-w-xl">
          <Input
            type="search"
            name="category-search"
            aria-label="Search categories and services"
            placeholder="Try AC repair, plumber, braids"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="rounded-2xl border-surface/15 bg-surface py-4 text-navy-900 shadow-lg placeholder:text-navy-900/60 dark:bg-surface dark:text-navy-900"
          />
        </div>
        {!searching && liveChips.length ? (
          <nav aria-label="Popular categories" className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-wrap lg:px-0">
            {liveChips.map((category) => (
              <Link key={category.slug} href={`/app/new/${category.slug}/`} className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-surface/25 bg-navy-950/50 px-4 text-sm font-bold text-surface transition hover:border-orange-400 hover:bg-orange-500 hover:text-navy-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
                {category.name}
              </Link>
            ))}
          </nav>
        ) : null}
      </HomeHero>

      {searching ? categorySection : (
        <>
          {isNewUser ? (
            <section aria-labelledby="start-heading">
              <HomeHeading id="start-heading" title="Your first ask takes a minute" />
              <ol className="grid gap-3 md:grid-cols-3">
                {['Choose a category', 'Say what you need, in a few words', 'Compare the quotes that arrive here'].map((step, i) => (
                  <li key={step} className={cn(homeCard, 'flex items-center gap-3 p-4 text-sm font-bold text-foreground')}>
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-orange-500 text-sm font-extrabold text-navy-900">{i + 1}</span>{step}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          {attentionItems.length > 0 ? (
            <section aria-labelledby="attention-heading">
              <HomeHeading id="attention-heading" title="Needs your attention" />
              <ul className="grid gap-3 lg:grid-cols-2">
                {attentionItems.slice(0, 4).map((item) => (
                  <li key={item.id}>
                    <Link href={item.href} className={cn(homeRow, 'h-full border-l-4 py-4 shadow-sm', item.kind === 'confirm_job' ? 'border-l-success' : 'border-l-orange-500')}>
                      <span className="min-w-0">
                        <span className="block text-sm font-extrabold text-foreground">{item.title}</span>
                        <span className="mt-0.5 block truncate text-sm text-muted-foreground">{item.body}</span>
                      </span>
                      <span className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-orange-500 px-4 text-sm font-extrabold text-navy-900">{item.cta}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {latestRequest || showPlan ? (
            <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:gap-8">
              {latestRequest ? (
                <section aria-labelledby="latest-request-heading" className="min-w-0">
                  <HomeHeading id="latest-request-heading" title="Your latest requests" href="/app/requests/" />
                  <ul className={cn(homeCard, 'divide-y divide-border/60 overflow-hidden')}>
                    {requests.slice(0, 3).map((request) => {
                      const items = request.payload?.items?.map((i) => i.serviceName).filter(Boolean).join(', ');
                      return (
                        <li key={request.id}>
                          <Link href={requestHref(request.id)} className="flex items-center gap-3 p-4 transition hover:bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-extrabold text-foreground lg:text-base">{request.title}</span>
                              <span className="mt-0.5 block truncate text-xs text-muted-foreground">{items || request.categoryName}</span>
                              <span className="mt-1 block text-xs text-muted-foreground">
                                {request.quotes.length > 0 ? `${request.quotes.length} quote${request.quotes.length === 1 ? '' : 's'}` : 'No quotes yet'} · {relativeTime(request.createdAt)}
                              </span>
                            </span>
                            <StatusPill status={request.status} underReview={request.underReview} ended={request.ended} awaitingPayment={awaitingPayment(request)} className="shrink-0" />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}
              <div className="min-w-0 space-y-7">
                {upcomingBookings.length > 0 ? (
                  <section aria-labelledby="bookings-heading">
                    <HomeHeading id="bookings-heading" title="Upcoming bookings" href="/app/bookings/" />
                    <ul className="space-y-2">
                      {upcomingBookings.slice(0, 2).map((request) => {
                        const booking = request.booking!;
                        return (
                          <li key={request.id}>
                            <Link href={requestHref(request.id)} className={homeRow}>
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-extrabold text-foreground">{booking.vendorName}</span>
                                <span className="mt-0.5 block text-xs text-muted-foreground">{formatNaira(createMoney(booking.totalMinor))}{booking.slotLabel ? ` · ${booking.slotLabel}` : ''}</span>
                              </span>
                              <span className="shrink-0 rounded-full bg-card-muted px-3 py-1 text-xs font-semibold text-muted-foreground first-letter:uppercase">{booking.status.replace(/_/g, ' ')}</span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ) : null}
                {showPlan ? (
                  <section aria-labelledby="plan-heading">
                    <HomeHeading id="plan-heading" title="Your plan" href="/app/plan/" link="View plan" />
                    <div className={cn(homeCard, 'space-y-3 p-4')}>
                      <p className="flex items-baseline justify-between gap-3"><span className="text-sm font-bold text-orange-text">{planName}</span>{planLimit > 0 ? <span className="text-xs text-muted-foreground">{planUsed} of {planLimit} used</span> : null}</p>
                      <p className="text-lg font-extrabold text-foreground">{planRemaining > 0 ? `${planRemaining} ask${planRemaining === 1 ? '' : 's'} left` : 'No asks left this month'}</p>
                      {planLimit > 0 ? <HomeMeter percent={(planUsed / planLimit) * 100} label="Asks used" /> : null}
                    </div>
                  </section>
                ) : null}
              </div>
            </div>
          ) : null}

          {categorySection}
          <PlugBanner mode="buyer" />
          <ClubHomeEntry side="import" />

          {travel.length ? (
            <section aria-labelledby="travel-heading">
              <HomeHeading id="travel-heading" title={TRAVEL_TOUR.name} />
              <ul className="grid gap-2 lg:grid-cols-3">
                {travel.map((link) => <li key={link.serviceSlug}><Link href={`/app/new/${link.categorySlug}/?linked=${link.serviceSlug}`} className={homeRow}><span className="text-sm font-extrabold text-foreground">{link.name}</span><span className="text-sm font-bold text-orange-text">Start</span></Link></li>)}
              </ul>
            </section>
          ) : null}

          {recentVendors.length > 0 ? (
            <section aria-labelledby="recent-vendors-heading">
              <HomeHeading id="recent-vendors-heading" title="Vendors you have used" />
              <ul className="grid gap-2 lg:grid-cols-3">
                {recentVendors.map((vendor) => (
                  <li key={vendor.requestId}>
                    <Link href={requestHref(vendor.requestId)} className={cn(homeRow, 'justify-start')}>
                      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-navy-950 text-sm font-extrabold text-surface dark:bg-navy-700">{vendor.alias.slice(0, 2).toUpperCase()}</span>
                      <span className="min-w-0"><span className="block truncate text-sm font-extrabold text-foreground">{vendor.alias}</span><span className="block truncate text-xs text-muted-foreground">{vendor.categoryName}</span></span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="trust-heading">
            <HomeHeading id="trust-heading" title="Why ask here" />
            <dl className={cn(homeCard, 'grid gap-5 p-5 lg:grid-cols-3 lg:p-7')}>
              {([
                ['Verified vendors', 'Each vendor passes identity and service checks before they quote.'],
                ['Offers side by side', 'See price, rating and response time together, then choose.'],
                ['Your number is private', 'Contact details are only shared after you pay.'],
              ] as const).map(([title, text]) => (
                <div key={title} className="border-l-2 border-orange-500 pl-4"><dt className="text-sm font-extrabold text-foreground">{title}</dt><dd className="mt-1 text-sm leading-relaxed text-muted-foreground">{text}</dd></div>
              ))}
            </dl>
          </section>

          <p className="flex min-h-11 flex-wrap items-center justify-center gap-2 text-center text-xs text-muted-foreground lg:hidden">
            {profile?.phoneE164 || profile?.phoneVerifiedAt ? (
              <><span>{maskPhoneE164(profile.phoneE164) ?? 'WhatsApp username account'}</span><span className="font-bold">{profile.phoneVerifiedAt ? 'Verified' : 'Not verified'}</span></>
            ) : (
              <Link href="/app/account/" className="inline-flex min-h-11 items-center font-semibold text-orange-text underline underline-offset-2">Add your WhatsApp number</Link>
            )}
          </p>
        </>
      )}
    </div>
  );
}
