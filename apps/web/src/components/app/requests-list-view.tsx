'use client';

import Link from 'next/link';
import { Button } from '@askalert/ui';
import { AppHeader } from './app-header';
import { EmptyState } from './empty-state';
import { StatusPill } from './status-pill';
import { useMockStore } from '../../lib/app/mock-store';
import { requestHref } from '../../lib/app/static-nav';

export function RequestsListView() {
  const { requests } = useMockStore();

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
        {requests.length === 0 ? (
          <EmptyState
            title="No asks yet"
            description="Start with shortlets, events or home care."
            action={
              <Button href="/app">Go home</Button>
            }
          />
        ) : (
          requests.map((request) => (
            <Link
              key={request.id}
              href={requestHref(request.id)}
              className="block rounded-[1.4rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)] transition hover:-translate-y-0.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-orange-text">
                    {request.categoryName}
                  </p>
                  <p className="mt-1 font-extrabold text-foreground">{request.title}</p>
                  {request.payload?.items && request.payload.items.length > 0 && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {request.payload.items.map((item) => item.serviceName).filter(Boolean).join(', ')}
                    </p>
                  )}
                </div>
                <StatusPill status={request.status} />
              </div>
              <p className="mt-3 text-sm text-muted-foreground">
                {request.quotes.length} quote{request.quotes.length === 1 ? '' : 's'} · tap to open
              </p>
            </Link>
          ))
        )}
      </div>
    </div>
  );
}
