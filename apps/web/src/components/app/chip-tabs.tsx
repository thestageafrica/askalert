'use client';

import { useEffect, useRef } from 'react';
import { cn } from '@askalert/ui';

/** Tabs of a list as a row of chips that scrolls sideways, each with its count. */
export function ChipTabs({ label, tabs, value, onChange }: { label: string; tabs: ReadonlyArray<{ value: string; label: string; count: number }>; value: string; onChange: (value: string) => void }) {
  const row = useRef<HTMLDivElement>(null);
  // The chosen chip is brought into the row, without moving the page.
  useEffect(() => {
    const chip = row.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (row.current && chip) row.current.scrollLeft = chip.offsetLeft - (row.current.clientWidth - chip.clientWidth) / 2;
  }, [value]);
  return (
    <div ref={row} role="tablist" aria-label={label} className="relative -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:px-0">
      {tabs.map((tab) => {
        const active = value === tab.value;
        return (
          <button key={tab.value || 'all'} type="button" role="tab" aria-selected={active} onClick={() => onChange(tab.value)}
            className={cn('min-h-11 shrink-0 rounded-full border px-4 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', active ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border bg-card text-foreground')}>
            {tab.label} <span className="tabular-nums opacity-75">{tab.count}</span>
          </button>
        );
      })}
    </div>
  );
}
