'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { leadsUnlocked } from '@askalert/db';
import { Button, cn } from '@askalert/ui';
import { countOf } from '@askalert/core';
import { useVendorPlanAllowances } from '../../lib/vendor/use-vendor-plan-allowances';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import type { VendorDeskFilter, VendorLead } from '../../lib/vendor/types';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import {
  DESK_FILTERS,
  deskFilterForLead,
  filterDeskLeads,
} from '../../lib/vendor/vendor-desk';
import { VendorStatusPanel } from './vendor-status-panel';
import { LeadDetailPanel } from './lead-detail-panel';
import { EmptyState } from '../app/empty-state';
import { ChipTabs } from '../app/chip-tabs';
import { LeadCard } from './lead-card';

export function LeadsInbox() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const focusId = searchParams.get('lead') ?? searchParams.get('id');
  const filterParam = searchParams.get('filter');
  const initialFilter: VendorDeskFilter =
    filterParam && DESK_FILTERS.some((item) => item.id === filterParam)
      ? (filterParam as VendorDeskFilter)
      : 'open';
  const {
    leads,
    draft,
    ready,
    deskLoading,
    deskError,
    leadsState,
    refreshDesk,
    usingMockFallback,
  } = useVendorStore();
  const { leadRemaining, leadLimit } = useVendorPlanAllowances();
  /** What the vendor tapped on the card, so the lead opens on that form. */
  const [start, setStart] = useState<{ id: string; form: 'quote' | 'decline' } | null>(null);
  const [filter, setFilter] = useState<VendorDeskFilter>(initialFilter);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(focusId);
  const [toast, setToast] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [offline, setOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  useEffect(() => {
    setSelectedId(focusId);
  }, [focusId]);

  useEffect(() => {
    if (filterParam && DESK_FILTERS.some((item) => item.id === filterParam)) {
      setFilter(filterParam as VendorDeskFilter);
    }
  }, [filterParam]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    const onOffline = () => setOffline(true);
    const onOnline = () => {
      setOffline(false);
      void refreshDesk();
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [refreshDesk]);

  const lastSelected = useRef<VendorLead | null>(null);
  const selected = useMemo(() => {
    const id = selectedId ?? focusId;
    if (!id) {
      return null;
    }
    // A refresh that briefly lacks the open lead must not close the panel the vendor is working in.
    return leads.find((lead) => lead.id === id) ?? (lastSelected.current?.id === id ? lastSelected.current : null);
  }, [leads, selectedId, focusId]);

  useEffect(() => {
    if (selected) {
      lastSelected.current = selected;
    }
  }, [selected]);

  const filtered = useMemo(
    () => filterDeskLeads(leads, filter, query),
    [leads, filter, query],
  );

  const filterCounts = useMemo(() => {
    const counts = Object.fromEntries(DESK_FILTERS.map((item) => [item.id, 0])) as Record<
      VendorDeskFilter,
      number
    >;
    for (const lead of leads) {
      counts[deskFilterForLead(lead)] += 1;
    }
    return counts;
  }, [leads]);

  useEffect(() => {
    if (!selected && filtered[0] && typeof window !== 'undefined' && window.innerWidth >= 768) {
      setSelectedId(filtered[0].id);
    }
  }, [filtered, selected]);

  if (!ready) {
    return <div className="h-48 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />;
  }

  if (!leadsUnlocked(draft.status)) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Leads</h1>
          <p className="mt-2 text-sm text-muted-foreground">Leads open when you are approved.</p>
        </div>
        <VendorStatusPanel />
        {draft.status === 'draft' ? (
          <Button href="/vendor/onboarding/" className="min-h-11">
            Continue onboarding
          </Button>
        ) : null}
      </div>
    );
  }

  const selectLead = (lead: VendorLead, form?: 'quote' | 'decline') => {
    setStart(form ? { id: lead.id, form } : null);
    setSelectedId(lead.id);
    setToast(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set('lead', lead.id);
    params.delete('id');
    router.replace(`/vendor/leads/?${params.toString()}`, { scroll: false });
  };

  return (
    <div className="space-y-4">
      <div className={cn(selected && 'hidden md:block')}>
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-3xl font-extrabold tracking-tight">Leads</h1>
          <div className="flex">
            <Button href="/vendor/quotes/" variant="ghost" className="min-h-11 px-3">Quotes & Deals</Button>
            <Button variant="ghost" className="min-h-11 px-3" aria-label="Refresh" disabled={deskLoading || !webSupabaseEnabled()} onClick={() => void refreshDesk()}>
              <svg aria-hidden viewBox="0 0 24 24" className={cn('size-5', deskLoading && 'motion-safe:animate-spin')} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6" /></svg>
            </Button>
          </div>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {usingMockFallback ? 'Demo mode: sample leads for local development.' : `${leadLimit > 0 ? `${countOf(leadRemaining, 'lead alert')} left this month. ` : ''}Lead alerts are WhatsApp messages about new leads.`}
        </p>
      </div>

      {offline ? (
        <p className="rounded-xl border border-border/60 bg-card-muted px-3 py-2 text-sm" role="status">
          You are offline. Showing the last loaded leads. Reconnect to refresh.
        </p>
      ) : null}

      {deskError ? (
        <div className="rounded-xl border border-danger/30 bg-card px-3 py-3 text-sm" role="alert">
          <p className="font-semibold text-foreground">{deskError}</p>
          <Button className="mt-2 min-h-11" variant="secondary" onClick={() => void refreshDesk()}>
            Try again
          </Button>
        </div>
      ) : null}

      {toast ? (
        <p className="text-sm font-medium text-foreground" role="status">
          {toast}
        </p>
      ) : null}

      <div className={cn('space-y-3', selected && 'hidden md:block')}>
        <ChipTabs label="Lead filters" value={filter} onChange={(id) => setFilter(id as VendorDeskFilter)} tabs={DESK_FILTERS.map((item) => ({ value: item.id, label: item.label, count: filterCounts[item.id] }))} />
        <input type="search" aria-label="Search leads" value={query} maxLength={80} onChange={(event) => setQuery(event.target.value)} placeholder="Search by area, service or title"
          className="min-h-11 w-full rounded-full border border-border bg-card px-4 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" />
      </div>

      {leads.length === 0 && leadsState === 'loading' ? (
        <ul aria-busy="true" aria-label="Loading your leads" className="space-y-3">
          {[1, 2, 3].map((n) => <li key={n} className="h-44 rounded-[1.4rem] bg-border/50 motion-safe:animate-pulse" />)}
        </ul>
      ) : leads.length === 0 && leadsState === 'failed' ? null : leads.length === 0 ? (
        <EmptyState
          title="No leads yet"
          description="AskAlert sends leads here when a buyer asks for a service you cover in an area you serve. Check your services and areas."
          action={
            <Button href="/vendor/services/" variant="secondary">
              Check my services
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,0.95fr)_minmax(0,1.15fr)] md:items-start">
          <div className={cn(selected ? 'hidden md:block' : 'block')}>
            {filtered.length === 0 ? (
              <EmptyState
                title={`No ${DESK_FILTERS.find((item) => item.id === filter)?.label.toLowerCase()} leads`}
                description="Try another tab, or clear the search."
                action={
                  <Button variant="secondary" onClick={() => setFilter('open')}>
                    Show open leads
                  </Button>
                }
              />
            ) : (
              <>
                <ul className="space-y-3" aria-label="Lead list">
                  {filtered.map((lead) => (
                    <li key={lead.id}>
                      <LeadCard lead={lead} now={nowMs} selected={selected?.id === lead.id} onOpen={(form) => selectLead(lead, form)} />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          <div
            className={cn(
              !selected ? 'hidden md:block' : 'block',
              'md:sticky md:top-24 md:max-h-[calc(100vh-7rem)] md:overflow-y-auto',
            )}
          >
            {selected ? (
              <div className="space-y-3">
                <LeadDetailPanel
                  lead={selected}
                  start={start?.id === selected.id ? start.form : null}
                  onAskStatus={setToast}
                  onBack={() => {
                    setSelectedId(null);
                    setStart(null);
                    router.replace('/vendor/leads/', { scroll: false });
                  }}
                />
              </div>
            ) : (
              <div className="hidden rounded-[1.5rem] border border-dashed border-border/60 bg-card p-6 md:block">
                <p className="text-sm font-extrabold text-foreground">Select a lead</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Open a lead to quote, revise, or ask a question.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
