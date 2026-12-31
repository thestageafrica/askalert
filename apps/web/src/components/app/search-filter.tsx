'use client';

import { useState } from 'react';
import { Button, Sheet, cn } from '@askalert/ui';
import { RANGE_OPTIONS, type ListFilters, type Option } from '../../lib/app/list-filters';

const field = 'min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/** One search box, with the other filters behind a button. */
export function SearchFilter({ filters, onChange, onClear, serviceOptions, placeholder }: { filters: ListFilters; onChange: (key: keyof ListFilters, value: string) => void; onClear: () => void; serviceOptions: Option[]; placeholder: string }) {
  const [open, setOpen] = useState(false);
  const set = [filters.service, filters.range].filter(Boolean).length;
  return (
    <div className="flex gap-2">
      <input type="search" aria-label={placeholder} placeholder={placeholder} value={filters.q} maxLength={80} onChange={(event) => onChange('q', event.target.value)}
        className="min-h-11 min-w-0 flex-1 rounded-full border border-border bg-card px-4 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" />
      <button type="button" onClick={() => setOpen(true)} aria-label={set ? `Filters, ${set} on` : 'Filters'}
        className={cn('relative flex size-11 shrink-0 items-center justify-center rounded-full border bg-card text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', set ? 'border-orange-500' : 'border-border')}>
        <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M7 12h10M10 17h4" /></svg>
        {set ? <span aria-hidden className="absolute right-0 top-0 size-3 rounded-full border-2 border-card bg-orange-500" /> : null}
      </button>
      <Sheet open={open} onOpenChange={setOpen} title="Filters" className="space-y-4 motion-safe:animate-[window-sheet-up_.28s_ease-out]">
        <label className="block space-y-1 text-sm font-semibold text-foreground">
          <span>Service</span>
          <select value={filters.service} onChange={(event) => onChange('service', event.target.value)} className={field}>
            <option value="">All services</option>
            {serviceOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className="block space-y-1 text-sm font-semibold text-foreground">
          <span>Date</span>
          <select value={filters.range} onChange={(event) => onChange('range', event.target.value)} className={field}>
            <option value="">Any time</option>
            {RANGE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <div className="flex gap-2 pt-2">
          <Button type="button" variant="secondary" className="flex-1" onClick={() => { onClear(); setOpen(false); }}>Clear</Button>
          <Button type="button" className="flex-1" onClick={() => setOpen(false)}>Done</Button>
        </div>
      </Sheet>
    </div>
  );
}
