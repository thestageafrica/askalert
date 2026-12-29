'use client';

import { cn } from '@askalert/ui';
import { caseChip, caseNote, caseRef, filterCases, lastActivityAt, relativeTime, tabCounts, type CaseTab } from '../../lib/app/support-view';
import type { SupportCase } from '../../lib/app/support-remote';
import { LifebuoyIcon, SearchIcon, ShieldAlertIcon } from './icons';
import { StatusBadge } from './status-badge';

const TABS: { value: CaseTab; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
];

export function CaseList({
  items,
  tab,
  onTab,
  query,
  onQuery,
  selectedId,
  onSelect,
  now,
}: {
  items: readonly SupportCase[];
  tab: CaseTab;
  onTab: (tab: CaseTab) => void;
  query: string;
  onQuery: (query: string) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  now: number;
}) {
  const counts = tabCounts(items);
  const shown = filterCases(items, tab, query);
  return (
    <div className="w-full min-w-0 space-y-3">
      <div className="relative">
        <label htmlFor="case-search" className="sr-only">
          Search your cases
        </label>
        <SearchIcon size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          id="case-search"
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Search by subject, job or reference"
          className="min-h-11 w-full rounded-2xl border border-border bg-card pl-10 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
        />
      </div>

      <div role="tablist" aria-label="Show cases" className="flex w-full min-w-0 gap-1 rounded-2xl bg-card-muted p-1">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => onTab(t.value)}
            className={cn(
              'flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl px-1 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
              tab === t.value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
            <span
              className={cn(
                'min-w-5 rounded-full px-1.5 text-[11px] tabular-nums',
                tab === t.value ? 'bg-navy-950 text-surface dark:bg-orange-500 dark:text-navy-900' : 'bg-border/60',
              )}
            >
              {counts[t.value]}
            </span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          {query ? 'Nothing matches your search.' : tab === 'open' ? 'No open cases. You are all caught up.' : 'Nothing here yet.'}
        </p>
      ) : (
        <ul className="min-w-0 space-y-2.5">
          {shown.map((item) => {
            const note = caseNote(item);
            const selected = item.id === selectedId;
            const Icon = item.kind === 'claim' ? ShieldAlertIcon : LifebuoyIcon;
            return (
              <li key={item.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onSelect(item.id)}
                  aria-current={selected ? 'true' : undefined}
                  className={cn(
                    'flex w-full min-w-0 gap-3 overflow-hidden rounded-[1.25rem] border p-3.5 text-left shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
                    selected ? 'border-orange-500/60 bg-orange-500/[0.07]' : 'border-border/70 bg-card hover:border-orange-500/40',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-10 shrink-0 items-center justify-center rounded-xl',
                      item.kind === 'claim' ? 'bg-orange-500/15 text-orange-text' : 'bg-navy-700/12 text-foreground dark:bg-surface/10',
                    )}
                  >
                    <Icon size={20} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                      <span className="truncate">
                        {item.kind === 'claim' ? 'Dispute' : 'Support'} · {caseRef(item)}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 normal-case tracking-normal">
                        {item.unread ? <span className="rounded-full bg-orange-500 px-1.5 py-0.5 text-[10px] font-extrabold text-navy-900">New</span> : null}
                        {relativeTime(lastActivityAt(item), now)}
                      </span>
                    </span>
                    <span className="mt-0.5 block truncate text-sm font-extrabold text-foreground">
                      {item.subject || item.job_title || 'Reported issue'}
                    </span>
                    {item.job_title ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {[item.job_title, item.job_ref].filter(Boolean).join(' · ')}
                      </span>
                    ) : null}
                    <span className="mt-2 flex items-center justify-between gap-2">
                      <span className={cn('truncate text-xs', note.tone === 'action' ? 'font-extrabold text-orange-text' : 'text-muted-foreground')}>
                        {note.text}
                      </span>
                      <StatusBadge status={caseChip(item)} />
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
