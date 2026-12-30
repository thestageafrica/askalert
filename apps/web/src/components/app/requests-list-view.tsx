'use client';

import Link from 'next/link';
import { Suspense } from 'react';
import { Button, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { EmptyState } from './empty-state';
import { ListCardBody, listCardClass, ListSection } from './list-card';
import { ListFilterBar, useListFilters } from './list-filter-bar';
import { StatusPill } from './status-pill';
import { filterRequests, requestServiceOptions, type Option } from '../../lib/app/list-filters';
import { REQUEST_STEPS, placeName, requestNote, requestStep, shortDate } from '../../lib/app/list-cards';
import { useMockStore } from '../../lib/app/mock-store';
import { useNotificationsStore } from '../../lib/app/notifications-store';
import { useRequestNews } from '../../lib/app/use-request-news';
import { requestHref } from '../../lib/app/static-nav';
import { awaitingPayment } from '../../lib/app/awaiting-payment';
import type { AppRequest, RequestStatus } from '../../lib/app/types';

const REQUEST_STATUS_OPTIONS: Option[] = [
  { value: 'searching', label: 'Searching' },
  { value: 'asking', label: 'Asking vendors' },
  { value: 'quotes_ready', label: 'Quotes ready' },
  { value: 'booked', label: 'Booked' },
  { value: 'completed', label: 'Completed' },
];

/** What needs the buyer comes first. */
const REQUEST_GROUPS: Array<{ title: string; statuses: RequestStatus[] }> = [
  { title: 'Waiting for your choice', statuses: ['quotes_ready'] },
  { title: 'We are working on these', statuses: ['searching', 'asking'] },
  { title: 'Booked', statuses: ['booked'] },
  { title: 'Completed', statuses: ['completed'] },
];

function RequestsListBody() {
  const { requests: allRequests } = useMockStore();
  const { filters, setFilter, clear } = useListFilters();
  const { unreadCount } = useNotificationsStore();
  const news = useRequestNews(unreadCount);
  const requests = filterRequests(allRequests, filters, Date.now());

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
      <div className="space-y-3 pt-2 lg:px-0">
        {allRequests.length > 0 ? (
          <ListFilterBar
            filters={filters}
            onChange={setFilter}
            onClear={clear}
            serviceOptions={requestServiceOptions(allRequests)}
            statusOptions={REQUEST_STATUS_OPTIONS}
            searchLabel="Title or service"
            resultCount={requests.length}
            totalCount={allRequests.length}
          />
        ) : null}
        {allRequests.length === 0 ? (
          <EmptyState
            title="No asks yet"
            description="Start with shortlets, events or home care."
            action={
              <Button href="/app">Go home</Button>
            }
          />
        ) : requests.length === 0 ? (
          <EmptyState
            title="No requests match"
            description="Try another service or status, or clear the filters."
            action={
              <Button type="button" variant="secondary" onClick={clear}>
                Clear filters
              </Button>
            }
          />
        ) : (
          REQUEST_GROUPS.map((group) => {
            const rows = requests.filter((r) => group.statuses.includes(r.status));
            return (
              <ListSection key={group.title} title={group.title} count={rows.length}>
                <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                  {rows.map((request) => (
                    <li key={request.id}>
                      <RequestRow request={request} fresh={news.includes(request.id)} />
                    </li>
                  ))}
                </ul>
              </ListSection>
            );
          })
        )}
      </div>
    </div>
  );
}

function RequestRow({ request, fresh }: { request: AppRequest; fresh: boolean }) {
  const services = request.payload?.items?.map((item) => item.serviceName).filter(Boolean).join(', ');
  return (
    <Link href={requestHref(request.id)} className={cn(listCardClass, 'h-full')}>
      <ListCardBody
        eyebrow={request.categoryName}
        title={services || request.title}
        badge={<span className="flex items-center gap-1.5">{fresh ? <span className="rounded-full bg-orange-500 px-2 py-0.5 text-xs font-extrabold text-navy-900">New</span> : null}<StatusPill status={request.status} underReview={request.underReview} ended={request.ended} awaitingPayment={awaitingPayment(request)} /></span>}
        facts={[
          { label: 'Area', value: placeName(request.payload?.location?.locationSlug) },
          { label: 'Needed', value: shortDate(request.payload?.startDate) },
          { label: 'Asked', value: shortDate(request.createdAt) },
        ]}
        progress={{ label: 'Request progress', steps: REQUEST_STEPS, current: requestStep(request.status) }}
        note={request.underReview ? 'Under review. AskAlert is looking into the issue you raised.' : request.ended === 'refunded' ? 'Cancelled after a review, with a full refund.' : request.ended ? 'This request was cancelled.' : requestNote(request)}
        actionNeeded={request.status === 'quotes_ready'}
        openLabel={request.status === 'quotes_ready' ? 'Compare' : 'Open'}
      />
    </Link>
  );
}

export function RequestsListView() {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
      <RequestsListBody />
    </Suspense>
  );
}
