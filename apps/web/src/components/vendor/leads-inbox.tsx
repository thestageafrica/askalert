'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { leadsUnlocked } from '@askalert/db';
import { Button, Input, cn } from '@askalert/ui';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { usePlanStore } from '../../lib/app/plan-store';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import type { VendorDeskFilter, VendorLead } from '../../lib/vendor/types';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import {
  DESK_FILTERS,
  deskFilterForLead,
  filterDeskLeads,
  formatExpiryCountdown,
} from '../../lib/vendor/vendor-desk';
import { VendorStatusPanel } from './vendor-status-panel';
import { LeadDetailPanel } from './lead-detail-panel';
import { askSummaryShortTitle } from '../../lib/format-ask-summary';
import { EmptyState } from '../app/empty-state';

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
    refreshDesk,
    usingMockFallback,
  } = useVendorStore();
  const { check } = usePlanStore();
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
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Leads</h1>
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

  const selectLead = (lead: VendorLead) => {
    setSelectedId(lead.id);
    setToast(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set('lead', lead.id);
    params.delete('id');
    router.replace(`/vendor/leads/?${params.toString()}`, { scroll: false });
  };

  const remaining = check('send_whatsapp').remaining;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Leads</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {usingMockFallback
              ? 'Demo mode — labelled sample leads for local development.'
              : webSupabaseEnabled()
                ? 'Live leads from AskAlert matching. Quotes stay under Quoted after refresh.'
                : 'Connect Supabase for live leads.'}
            {remaining != null ? ` ${remaining} lead alerts left this month.` : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button href="/vendor/quotes/" variant="secondary" className="min-h-11">
            Quotes & Deals
          </Button>
          <Button
            variant="ghost"
            className="min-h-11"
            disabled={deskLoading || !webSupabaseEnabled()}
            onClick={() => void refreshDesk()}
          >
            {deskLoading ? 'Refreshing…' : 'Refresh'}
          </Button>
        </div>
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

      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Lead filters">
        {DESK_FILTERS.map((item) => {
          const active = filter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={cn(
                'min-h-11 shrink-0 rounded-full px-3.5 text-sm font-bold transition',
                active
                  ? 'bg-orange-500 text-navy-900'
                  : 'border border-border/60 bg-card text-muted-foreground hover:text-foreground',
              )}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
              <span className="ml-1.5 text-xs opacity-80">{filterCounts[item.id]}</span>
            </button>
          );
        })}
      </div>

      <Input
        label="Search leads"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Area, category, buyer alias…"
      />

      {leads.length === 0 && !deskLoading ? (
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
        <div className="grid gap-4 md:grid-cols-[minmax(0,0.95fr)_minmax(0,1.15fr)] md:items-start">
          <div className={cn(selected ? 'hidden md:block' : 'block')}>
            {filtered.length === 0 ? (
              <EmptyState
                title={`No ${DESK_FILTERS.find((item) => item.id === filter)?.label.toLowerCase()} leads`}
                description="Try another filter, clear search, or refresh the desk."
                action={
                  <Button variant="secondary" onClick={() => setFilter('open')}>
                    Show open leads
                  </Button>
                }
              />
            ) : (
              <>
                <ul className="hidden space-y-1.5 md:block" aria-label="Lead list">
                  {filtered.map((lead) => (
                    <LeadRow
                      key={lead.id}
                      lead={lead}
                      active={selected?.id === lead.id}
                      nowMs={nowMs}
                      onSelect={() => selectLead(lead)}
                    />
                  ))}
                </ul>
                <ul className="space-y-3 md:hidden" aria-label="Lead cards">
                  {filtered.map((lead) => (
                    <li key={lead.id}>
                      <button
                        type="button"
                        className="w-full rounded-[1.25rem] border border-border/60 bg-card px-4 py-3 text-left transition hover:border-orange-500/30"
                        onClick={() => selectLead(lead)}
                      >
                        <LeadCardBody lead={lead} nowMs={nowMs} />
                      </button>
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
                <button
                  type="button"
                  className="min-h-11 text-sm font-bold text-orange-text md:hidden"
                  onClick={() => {
                    setSelectedId(null);
                    router.replace('/vendor/leads/', { scroll: false });
                  }}
                >
                  ← Back to list
                </button>
                <LeadDetailPanel lead={selected} onAskStatus={setToast} />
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

function LeadRow({
  lead,
  active,
  nowMs,
  onSelect,
}: {
  lead: VendorLead;
  active: boolean;
  nowMs: number;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className={cn(
          'w-full rounded-xl border px-3 py-2.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500',
          active
            ? 'border-orange-500/40 bg-orange-500/10'
            : 'border-border/60 bg-card hover:border-orange-500/30',
        )}
        onClick={onSelect}
        aria-current={active ? 'true' : undefined}
      >
        <LeadCardBody lead={lead} nowMs={nowMs} />
      </button>
    </li>
  );
}

function LeadCardBody({ lead, nowMs }: { lead: VendorLead; nowMs: number }) {
  const expiry = formatExpiryCountdown(lead.expiresAt, nowMs);
  return (
    <div className="flex items-start gap-3">
      <span className="mt-1.5 flex size-2.5 shrink-0" aria-hidden>
        {lead.unread ? (
          <span className="size-2.5 rounded-full bg-orange-500" title="Unread" />
        ) : (
          <span className="size-2.5 rounded-full bg-transparent" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-extrabold text-foreground">
            {askSummaryShortTitle(lead.summary, lead.title)}
          </p>
          {lead.chatId ? (
            <span className="shrink-0 rounded-md bg-navy-950/8 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-orange-text">
              Chat
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {lead.categoryName} · {lead.area} · {formatNaira(createMoney(lead.budgetMinor))}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <span className="rounded-full bg-card-muted px-2 py-0.5 text-[10px] font-bold uppercase text-muted-foreground">
            {deskFilterForLead(lead).replace('_', ' ')}
          </span>
          {lead.activeQuote ? (
            <span className="rounded-full bg-orange-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-orange-text">
              {formatNaira(createMoney(lead.activeQuote.amountMinor))} · {lead.activeQuote.status}
            </span>
          ) : null}
          {expiry ? (
            <span className="rounded-full bg-card-muted px-2 py-0.5 text-[10px] font-bold uppercase text-muted-foreground">
              {expiry}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
