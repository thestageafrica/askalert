'use client';

import Link from 'next/link';
import { CATEGORY_AVAILABILITY_MESSAGE, TRAVEL_TOUR, travelLinks } from '@askalert/catalog';
import { countOf } from '@askalert/core';
import { useCatalogVersion } from '../../lib/catalog/catalog-sync';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, Input, cn, useKeptText } from '@askalert/ui';
import { ChannelCard } from './channel-card';
import { ExportHomeEntry } from '../club/export-showcase';
import { ClubHomeEntry } from '../club/home-entry';
import { PlugBanner } from './plug-parts';
import { FromAskAlert } from './blog-parts';
import { UsedVendors } from './used-vendors';
import { WhatsAppWindowCard } from './whatsapp-window';
import { useFeatureSwitches } from '../../lib/app/feature-switches';
import { HomeHeading, HomeHero, greeting, homeCard, homeRow } from './home-parts';
import { HomeSlot } from './home-slot';
import { Pill } from './job-pill';
import { VoiceSearch } from './voice-search';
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
  searchFromSpeech,
} from '../../lib/app/service-search';
import { requestHref } from '../../lib/app/static-nav';
import { buyerTileAvailability } from '../../lib/buyer-categories';
import type { AppRequest } from '../../lib/app/types';
import { useCategories } from '../../lib/use-categories';
import { awaitingPayment } from '../../lib/app/awaiting-payment';
import { bookingPill, bookingWhen, upcomingBookings } from '../../lib/app/buyer-jobs';
import { needsYou, type NeedsYou } from '../../lib/app/needs-you';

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

const CATEGORY_TILES = 6;
/** The list is read again when the person comes back to the page, but not more often than this. */
const STALE_MS = 15_000;

const NEEDS_ICON: Record<NeedsYou['kind'], string> = {
  confirm: 'm5 12.5 4.5 4.5L19 7.5',
  visit: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  quotes: 'M4 5h16v11H9l-5 4V5Z',
};

/** Shown to someone who has not asked for anything yet, and to nobody else. */
const WHY = [
  ['Verified vendors', 'Each vendor passes identity and service checks before they quote.'],
  ['Offers side by side', 'See price, rating and response time together, then choose.'],
  ['Your number is private', 'Contact details are only shared after you pay.'],
] as const;

function isLiveCategory(status: string) {
  return status === 'pilot' || status === 'live';
}

export function HomeView() {
  const { requests, requestsState, refreshRequests } = useMockStore();
  const { refresh: refreshPlan, ready: planReady } = usePlanStore();
  const { requestRemaining: asksLeft, requestLimit: askLimit } = useBuyerPlanAllowances();
  const { profile } = useAuth();
  const [channel, setChannel] = useState(false);
  const bannerArt = useFeatureSwitches()?.buyer_banner_art === true;
  const { categories: allCategories, loading } = useCategories();
  const [query, setQuery] = useKeptText('service-search');

  // Coming back to this page, or to the app, reads the requests again when the list is older than a moment.
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === 'visible') void refreshRequests(STALE_MS);
    };
    look();
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    return () => {
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('focus', look);
    };
  }, [refreshRequests]);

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

  const waiting = useMemo(() => needsYou(requests), [requests]);
  const upcoming = useMemo(() => upcomingBookings(requests), [requests]);

  const isNewUser = requestsState === 'ready' && requests.length === 0;
  const firstName = profile?.displayName?.trim().split(/\s+/)[0];
  const live = categories.filter((category) => isLiveCategory(category.status));
  const later = categories.filter((category) => !isLiveCategory(category.status));
  const travel = travelLinks();

  const tiles = searching ? live : live.slice(0, CATEGORY_TILES);
  // Under the vendors a buyer has used. A new buyer has none, so there it sits above "Why ask here".
  const exportSection = <HomeSlot id="buyer-export"><ExportHomeEntry /></HomeSlot>;
  const categorySection = (
    <section aria-labelledby="categories-heading">
      <HomeHeading id="categories-heading" title={searching ? 'Search results' : 'Categories'} href="/app/services/" link="All services" />
      {loading ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3" aria-busy="true" aria-label="Loading categories">
          {Array.from({ length: CATEGORY_TILES }, (_, slot) => <div key={slot} className="h-[4.25rem] rounded-2xl bg-card-muted motion-safe:animate-pulse" />)}
        </div>
      ) : categories.length === 0 ? (
        <EmptyState title="No matches" description="Try another word, or clear the search to see every category." action={<Button variant="secondary" onClick={() => setQuery('')}>Clear search</Button>} />
      ) : (
        <div className="space-y-4">
          {tiles.length ? (
            <ul className={cn('grid gap-3', searching ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-2 md:grid-cols-3')}>
              {tiles.map((category) => {
                const matched = searching ? matchingServiceNames(serviceEntries, query, category.slug, 2) : [];
                const full = buyerTileAvailability(category.status) === 'full';
                return (
                  <li key={category.slug}>
                    <Link href={`/app/new/${category.slug}/`} className={cn(homeCard, 'relative flex h-full min-h-[4.25rem] items-center gap-2.5 rounded-2xl p-2.5 pr-4 transition hover:border-orange-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500')}>
                      <CategoryGlyph slug={category.slug} live className="shrink-0" />
                      <span className="min-w-0">
                        <span className="line-clamp-2 text-sm font-extrabold leading-tight text-foreground">{category.name}</span>
                        {matched.length ? <span className="mt-0.5 block text-xs text-muted-foreground">Has {matched.join(', ')}</span> : null}
                      </span>
                      <span role="img" aria-label={CATEGORY_AVAILABILITY_MESSAGE[buyerTileAvailability(category.status)] ?? 'Live'} className={cn('absolute right-2.5 top-2.5 size-2 rounded-full', full ? 'bg-success' : 'bg-warning')} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {later.length ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <h3 className="font-bold text-foreground">Coming soon</h3>
              {later.map((category) => <span key={category.slug} className="rounded-full border border-dashed border-border px-3 py-1.5 text-muted-foreground">{category.name}</span>)}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );

  return (
    <div className="space-y-6 lg:space-y-9">
      <HomeHero image="/brand/askalert-images-1.jpg" art={bannerArt} className="-mx-4 rounded-b-3xl px-4 pb-5 pt-6 lg:mx-0 lg:rounded-3xl lg:px-10 lg:py-12">
        <p className="text-sm font-semibold text-surface/85">{greeting(new Date().getHours())}{firstName ? `, ${firstName}` : ''}</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight lg:mt-2 lg:text-5xl">What do you need?</h1>
        <div className="relative mt-4 max-w-xl">
          <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-4 top-1/2 z-10 size-5 -translate-y-1/2 text-navy-900/60" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
          <Input
            type="search"
            name="category-search"
            aria-label="Search categories and services"
            placeholder="Try AC repair or braids"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="min-h-14 rounded-full border-surface/15 bg-surface pl-11 pr-14 text-navy-900 shadow-lg placeholder:text-navy-900/60 dark:bg-surface dark:text-navy-900"
          />
          <VoiceSearch onWords={(words) => setQuery(searchFromSpeech(serviceEntries, words))} />
        </div>
        {!searching ? (
          <nav aria-label="Popular categories" className="-mx-4 mt-4 flex min-h-12 gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:mx-0 lg:flex-wrap lg:px-0">
            {liveChips.map((category) => (
              <Link key={category.slug} href={`/app/new/${category.slug}/`} className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-surface/25 bg-navy-950/50 px-4 text-sm font-bold text-surface transition hover:border-orange-400 hover:bg-orange-500 hover:text-navy-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
                {category.name}
              </Link>
            ))}
          </nav>
        ) : null}
      </HomeHero>

      <WhatsAppWindowCard side="buyer" onChannel={setChannel} />

      {searching ? categorySection : (
        <>
          {isNewUser ? <FirstAsk>{exportSection}</FirstAsk> : null}

          {waiting.length > 0 ? (
            <section aria-labelledby="attention-heading" className="overflow-hidden rounded-3xl border-2 border-orange-500 bg-card shadow-sm">
              <h2 id="attention-heading" className="px-4 pt-3 text-base font-extrabold text-foreground">Needs you</h2>
              <ul className="divide-y divide-border/60">
                {waiting.slice(0, 4).map((item) => (
                  <li key={item.id}>
                    <Link href={item.href} className="flex min-h-16 items-center gap-3 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-orange-500/15 text-orange-text">
                        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={NEEDS_ICON[item.kind]} /></svg>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-extrabold text-foreground">{item.title}</span>
                        <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{item.reason}</span>
                      </span>
                      <span className={cn('inline-flex min-h-9 shrink-0 items-center rounded-full px-4 text-sm font-extrabold', item.kind === 'visit' ? 'border border-border text-foreground' : 'bg-orange-500 text-navy-900')}>{item.button}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {isNewUser ? null : (
            <div className={cn('grid grid-cols-1 gap-6 lg:items-start lg:gap-8', upcoming.length > 0 && 'lg:grid-cols-2')}>
              <section aria-labelledby="requests-heading" className="min-w-0">
                <HomeHeading id="requests-heading" title={requests.length ? `Your requests (${requests.length})` : 'Your requests'} href="/app/requests/" />
                {requests.length === 0 && requestsState === 'failed' ? (
                  <div role="alert" className={cn(homeCard, 'flex flex-wrap items-center justify-between gap-3 p-4')}>
                    <p className="text-sm font-semibold text-foreground">Could not load your requests.</p>
                    <Button variant="secondary" className="min-h-11" onClick={() => void refreshRequests()}>Try again</Button>
                  </div>
                ) : requests.length === 0 ? (
                  <div aria-busy="true" aria-label="Loading your requests" className={cn(homeCard, 'divide-y divide-border/60')}>
                    {[0, 1, 2].map((row) => (
                      <div key={row} className="flex h-[4.25rem] flex-col justify-center gap-2 px-4">
                        <span className="h-3.5 w-3/5 rounded-full bg-card-muted motion-safe:animate-pulse" />
                        <span className="h-3 w-2/5 rounded-full bg-card-muted motion-safe:animate-pulse" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <ul className={cn(homeCard, 'divide-y divide-border/60 overflow-hidden')}>
                    {requests.slice(0, 3).map((request) => (
                      <li key={request.id}>
                        <Link href={requestHref(request.id)} className="flex min-h-[4.25rem] items-center gap-3 px-4 py-2.5 transition hover:bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-extrabold text-foreground">{request.title}</span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">{request.quotes.length > 0 ? countOf(request.quotes.length, 'quote') : 'No quotes yet'} · {relativeTime(request.createdAt)}</span>
                          </span>
                          <StatusPill status={request.status} underReview={request.underReview} ended={request.ended} awaitingPayment={awaitingPayment(request)} className="shrink-0" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {planReady && askLimit > 0 && asksLeft <= 1 ? (
                  <Link href="/app/plan/" className="mt-3 flex min-h-11 items-center gap-2 rounded-2xl bg-warning/15 px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
                    <span className="flex-1">{asksLeft === 1 ? '1 ask left this month' : 'No asks left this month'}</span>
                    <span className="font-bold text-orange-text">View plan</span>
                  </Link>
                ) : null}
              </section>

              {upcoming.length > 0 ? (
                <section aria-labelledby="bookings-heading" className="min-w-0">
                  <HomeHeading id="bookings-heading" title="Upcoming bookings" href="/app/bookings/" />
                  <ul className={cn(homeCard, 'divide-y divide-border/60 overflow-hidden')}>
                    {upcoming.slice(0, 3).map((request) => {
                      const pill = bookingPill(request);
                      return (
                        <li key={request.id}>
                          <Link href={requestHref(request.id)} className="flex min-h-[4.25rem] items-center gap-3 px-4 py-2.5 transition hover:bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-extrabold text-foreground">{request.booking?.vendorName}</span>
                              <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{bookingWhen(request)} · {serviceName(request)}</span>
                            </span>
                            <Pill tone={pill.tone}>{pill.label}</Pill>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}
            </div>
          )}

          {categorySection}
          <HomeSlot id="buyer-plug"><PlugBanner mode="buyer" /></HomeSlot>
          <HomeSlot id="buyer-club"><ClubHomeEntry side="import" /></HomeSlot>

          {travel.length ? (
            <section aria-labelledby="travel-heading">
              <HomeHeading id="travel-heading" title={TRAVEL_TOUR.name} />
              <ul className="grid grid-cols-1 gap-2 lg:grid-cols-3">
                {travel.map((link) => <li key={link.serviceSlug}><Link href={`/app/new/${link.categorySlug}/?linked=${link.serviceSlug}`} className={homeRow}><span className="text-sm font-extrabold text-foreground">{link.name}</span><span className="text-sm font-bold text-orange-text">Start</span></Link></li>)}
              </ul>
            </section>
          ) : null}

          <HomeSlot id="buyer-vendors"><UsedVendors requests={requests} /></HomeSlot>
          {isNewUser ? null : exportSection}
          <HomeSlot id="buyer-blog"><FromAskAlert mode="buyer" /></HomeSlot>
          {channel ? <ChannelCard place="home" /> : null}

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

/** What was booked, short: the first service, else the category. */
const serviceName = (request: AppRequest): string => request.payload?.items?.[0]?.serviceName || request.categoryName;

function FirstAsk({ children }: { children: ReactNode }) {
  return (
    <section aria-labelledby="start-heading" className="space-y-3">
      <HomeHeading id="start-heading" title="Your first ask takes a minute" />
      <ol className={cn(homeCard, 'divide-y divide-border/60')}>
        {['Choose a category', 'Say what you need, in a few words', 'Compare the quotes that arrive here'].map((step, i) => (
          <li key={step} className="flex min-h-14 items-center gap-3 px-4 py-2 text-sm font-bold text-foreground">
            <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-orange-500 text-sm font-extrabold text-navy-900">{i + 1}</span>{step}
          </li>
        ))}
      </ol>
      {children}
      <h3 className="pt-2 text-base font-extrabold tracking-tight text-foreground">Why ask here</h3>
      <dl className={cn(homeCard, 'divide-y divide-border/60 px-4')}>
        {WHY.map(([title, text]) => <div key={title} className="py-3"><dt className="text-sm font-extrabold text-foreground">{title}</dt><dd className="mt-0.5 text-sm text-muted-foreground">{text}</dd></div>)}
      </dl>
    </section>
  );
}
