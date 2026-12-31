'use client';

import Link from 'next/link';
import { Suspense, useState } from 'react';
import { Button, Sheet, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { EmptyState } from './empty-state';
import { useListFilters } from './list-filter-bar';
import { StatusPill } from './status-pill';
import { RANGE_OPTIONS, filterRequests, requestGroup, requestServiceOptions, type ListFilters, type Option, type RequestGroup } from '../../lib/app/list-filters';
import { REQUEST_STEPS, askedAgo, placeName, requestAction, requestStep, shortDate } from '../../lib/app/list-cards';
import { useMockStore } from '../../lib/app/mock-store';
import { useNotificationsStore } from '../../lib/app/notifications-store';
import { againHref } from '../../lib/app/request-again';
import { useRequestNews } from '../../lib/app/use-request-news';
import { requestHref } from '../../lib/app/static-nav';
import { awaitingPayment } from '../../lib/app/awaiting-payment';
import type { AppRequest } from '../../lib/app/types';

const STATUS_OPTIONS: Option[] = [
  { value: 'searching', label: 'Searching' },
  { value: 'asking', label: 'Asking vendors' },
  { value: 'quotes_ready', label: 'Quotes ready' },
  { value: 'booked', label: 'Booked' },
  { value: 'completed', label: 'Completed' },
  { value: 'ended', label: 'Ended or cancelled' },
];

/** What needs the buyer comes first. */
const GROUPS: ReadonlyArray<{ value: RequestGroup; label: string }> = [
  { value: 'waiting', label: 'Waiting for your choice' },
  { value: 'active', label: 'Active' },
  { value: 'booked', label: 'Booked' },
  { value: 'ended', label: 'Ended' },
];

const PAGE = 10;
const ring = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
const picked = (on: boolean) => cn('min-h-11 rounded-full border px-4 text-sm font-bold text-foreground transition', ring, on ? 'border-orange-500 bg-orange-500/15' : 'border-border bg-card');

function RequestsListBody() {
  const { requests: all, requestsState, refreshRequests } = useMockStore();
  const { filters, setFilter, clear } = useListFilters();
  const { unreadCount } = useNotificationsStore();
  const news = useRequestNews(unreadCount);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const now = Date.now();
  // The chips count what the search and the filters leave, so the numbers and the list always agree.
  const found = filterRequests(all, { ...filters, tab: '' }, now);
  const rows = GROUPS.flatMap((g) => (filters.tab && filters.tab !== g.value ? [] : found.filter((r) => requestGroup(r) === g.value)));
  const visible = rows.slice(0, shown);
  const inSheet = [filters.service, filters.status, filters.range].filter(Boolean).length;
  // The name comes from the buyer's own list, never from the address.
  const vendorName = filters.vendor ? (all.find((r) => r.booking?.vendorId === filters.vendor)?.booking?.vendorName ?? all.flatMap((r) => r.quotes).find((q) => q.vendorId === filters.vendor)?.vendorAlias ?? 'this vendor') : null;
  const reset = (tabToo = false) => {
    clear(tabToo);
    setShown(PAGE);
  };

  return (
    <div>
      <div className="lg:hidden">
        <AppHeader title="Requests" subtitle="Everything AskAlert is chasing for you." />
      </div>
      <div className="hidden px-0 pb-4 pt-2 lg:block">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-text">Your activity</p>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-foreground">Requests</h1>
        <p className="mt-1 text-sm text-muted-foreground">Everything AskAlert is chasing for you.</p>
      </div>
      <div className="space-y-4 pt-2 lg:px-0">
        {all.length > 0 ? (
          <div className="space-y-3">
            <div className="flex gap-2">
              <input type="search" aria-label="Search your requests" placeholder="Search your requests" maxLength={80} value={filters.q}
                onChange={(event) => { setFilter('q', event.target.value); setShown(PAGE); }}
                className={cn('min-h-11 min-w-0 flex-1 rounded-full border border-border bg-card px-4 text-base text-foreground placeholder:text-muted-foreground', ring)} />
              <Button type="button" variant="secondary" className="min-h-11 shrink-0" aria-haspopup="dialog" onClick={() => setOpen(true)}>
                Filters{inSheet > 0 ? ` (${inSheet})` : ''}
              </Button>
            </div>
            {vendorName ? (
              <p className="flex min-h-11 items-center gap-2 rounded-2xl bg-orange-500/15 pl-4 text-sm font-bold text-foreground">
                <span className="min-w-0 flex-1">Showing jobs with {vendorName}</span>
                <button type="button" onClick={() => { setFilter('vendor', ''); setShown(PAGE); }} className={cn('min-h-11 shrink-0 rounded-full px-4 text-orange-text', ring)}>Clear</button>
              </p>
            ) : null}
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Show one part of the list">
              {GROUPS.map((g) => {
                const on = filters.tab === g.value;
                return (
                  <button key={g.value} type="button" aria-pressed={on} onClick={() => { setFilter('tab', on ? '' : g.value); setShown(PAGE); }} className={cn(picked(on), 'flex shrink-0 items-center gap-2')}>
                    {g.label}
                    <span className="rounded-full bg-card-muted px-2 py-0.5 text-xs">{found.filter((r) => requestGroup(r) === g.value).length}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {all.length === 0 && requestsState === 'loading' ? <RequestsSkeleton /> : null}
        {all.length === 0 && requestsState === 'failed' ? (
          <EmptyState title="We could not load your requests" description="Check your internet, then try again." action={<Button type="button" onClick={() => void refreshRequests()}>Try again</Button>} />
        ) : null}
        {all.length === 0 && requestsState === 'ready' ? (
          <EmptyState title="Nothing here yet" description="Tell us what you need once. We ask the vendors and bring their prices here." action={<Button href="/app/new/">Ask for something</Button>} />
        ) : null}
        {all.length > 0 && rows.length === 0 ? (
          <EmptyState title="No requests match" description="Try another word, or clear the filters." action={<Button type="button" variant="secondary" onClick={() => reset(true)}>Show all</Button>} />
        ) : null}

        {GROUPS.map((group) => {
          const part = visible.filter((r) => requestGroup(r) === group.value);
          if (part.length === 0) return null;
          return (
            <section key={group.value} aria-label={group.label} className="space-y-3">
              <h2 className="text-sm font-extrabold text-foreground">{group.label}</h2>
              <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                {part.map((request) => <li key={request.id}><RequestCard request={request} fresh={news.includes(request.id)} /></li>)}
              </ul>
            </section>
          );
        })}
        {rows.length > shown ? (
          <Button type="button" variant="secondary" className="min-h-11 w-full" onClick={() => setShown((n) => n + PAGE)}>Show more ({rows.length - shown} left)</Button>
        ) : null}
      </div>
      <FilterSheet open={open} onOpenChange={setOpen} filters={filters} services={requestServiceOptions(all)} count={rows.length} onClear={() => reset()}
        onChange={(key, value) => { setFilter(key, value); setShown(PAGE); }} />
    </div>
  );
}

function FilterSheet({ open, onOpenChange, filters, services, count, onChange, onClear }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filters: ListFilters;
  services: Option[];
  count: number;
  onChange: (key: keyof ListFilters, value: string) => void;
  onClear: () => void;
}) {
  const parts: Array<{ key: 'service' | 'status' | 'range'; label: string; any: string; options: readonly Option[] }> = [
    { key: 'service', label: 'Service', any: 'All services', options: services },
    { key: 'status', label: 'Status', any: 'All', options: STATUS_OPTIONS },
    { key: 'range', label: 'When you asked', any: 'Any time', options: RANGE_OPTIONS },
  ];
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Filters">
      <div className="space-y-5">
        {parts.map((p) => (
          <div key={p.key} role="group" aria-label={p.label}>
            <p className="text-sm font-extrabold text-foreground">{p.label}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {[{ value: '', label: p.any }, ...p.options].map((o) => (
                <button key={o.value} type="button" aria-pressed={filters[p.key] === o.value} onClick={() => onChange(p.key, o.value)} className={picked(filters[p.key] === o.value)}>{o.label}</button>
              ))}
            </div>
          </div>
        ))}
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" className="min-h-11" onClick={onClear}>Clear</Button>
          <Button type="button" className="min-h-11" onClick={() => onOpenChange(false)}>Show {count}</Button>
        </div>
      </div>
    </Sheet>
  );
}

export function RequestCard({ request, fresh }: { request: AppRequest; fresh: boolean }) {
  const services = request.payload?.items?.map((item) => item.serviceName).filter(Boolean).join(', ') || request.title;
  const place = placeName(request.payload?.location?.locationSlug);
  const needed = shortDate(request.payload?.startDate);
  const waiting = awaitingPayment(request);
  const action = requestAction(request, waiting);
  const over = requestGroup(request) === 'ended';
  const step = requestStep(request.status);
  return (
    <article className={cn('rounded-[1.4rem] border bg-card shadow-sm transition hover:border-orange-500/40', action.yours ? 'border-orange-500/40' : 'border-border/60')}>
      <Link href={requestHref(request.id)} className={cn('block space-y-2.5 rounded-[1.4rem] p-4', ring, over && 'opacity-75')}>
        <span className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5">
            <StatusPill status={request.status} underReview={request.underReview} ended={request.ended} awaitingPayment={waiting} />
            {fresh ? <span className="rounded-full bg-orange-500 px-2 py-0.5 text-xs font-extrabold text-navy-900">New</span> : null}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">{askedAgo(request.createdAt)}</span>
        </span>
        <span className="block truncate text-base font-extrabold text-foreground">{services}{place ? <span className="font-semibold text-muted-foreground"> · {place}</span> : null}</span>
        <span className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>{needed ? `Needed ${needed}` : 'No date yet'}</span>
          {over ? null : (
            <span role="img" aria-label={`Progress: ${REQUEST_STEPS[step] ?? REQUEST_STEPS[0]}, step ${step + 1} of ${REQUEST_STEPS.length}`} className="flex items-center gap-1.5">
              {REQUEST_STEPS.map((name, i) => <span key={name} aria-hidden className={cn('size-2 rounded-full', i <= step ? 'bg-orange-500' : 'bg-border', i === step && 'ring-2 ring-orange-500/30')} />)}
            </span>
          )}
        </span>
        {over ? <span className="block text-sm text-foreground">{action.text}</span> : (
          <span className={cn('flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 text-sm', action.yours ? 'bg-orange-500 font-extrabold text-navy-900' : 'bg-card-muted font-semibold text-foreground')}>
            {action.text}
            <span aria-hidden>›</span>
          </span>
        )}
      </Link>
      {over ? <div className="px-4 pb-4"><Button href={againHref(request.id)} variant="secondary" className="min-h-11 w-full">Send again</Button></div> : null}
    </article>
  );
}

function RequestsSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading your requests">
      <div className="h-11 rounded-full bg-card-muted motion-safe:animate-pulse" />
      {[0, 1, 2].map((i) => <div key={i} className="h-40 rounded-[1.4rem] bg-card-muted motion-safe:animate-pulse" />)}
    </div>
  );
}

export function RequestsListView() {
  return (
    <Suspense fallback={<RequestsSkeleton />}>
      <RequestsListBody />
    </Suspense>
  );
}
