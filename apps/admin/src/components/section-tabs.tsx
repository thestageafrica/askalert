'use client';

import { Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@askalert/ui';
import { findSections, type FoundSection } from '../lib/section-search';
import { LoadingRows, SearchField } from './admin-ui';
import { FOCUS, pill } from './on-this-page';
import { useUrlFilter } from './url-filters';

export type PageSection = {
  id: string;
  label: string;
  /** How many things wait inside. Nothing is shown at 0. */
  count?: number;
  /** What a person may look for in here: the headings and setting names. */
  finds?: readonly string[];
  content: ReactNode;
};

export function CountPill({ value, on = false }: { value: number; on?: boolean }) {
  if (value <= 0) return null;
  return (
    <span className={cn('inline-flex min-h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-extrabold tabular-nums', on ? 'bg-navy-950 text-orange-400' : 'bg-orange-500 text-navy-900')}>
      {value > 99 ? '99+' : value}
    </span>
  );
}

/** The row of tabs. Arrow keys move between them; every tab stays in view because the row wraps. */
export function TabStrip({ label, tabs, value, onChange, idBase }: {
  label: string; tabs: readonly { id: string; label: string; count?: number }[]; value: string; onChange: (id: string) => void; idBase: string;
}) {
  const row = useRef<HTMLDivElement | null>(null);
  const onKey = (event: KeyboardEvent) => {
    const at = tabs.findIndex((t) => t.id === value);
    const last = tabs.length - 1;
    const to = event.key === 'ArrowRight' ? (at === last ? 0 : at + 1) : event.key === 'ArrowLeft' ? (at <= 0 ? last : at - 1) : event.key === 'Home' ? 0 : event.key === 'End' ? last : -1;
    const next = tabs[to];
    if (!next) return;
    event.preventDefault();
    onChange(next.id);
    row.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[to]?.focus();
  };
  return (
    <div ref={row} role="tablist" aria-label={label} className="flex flex-wrap gap-1.5" onKeyDown={onKey}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" id={`${idBase}-tab-${t.id}`} aria-controls={`${idBase}-panel-${t.id}`} aria-selected={t.id === value}
          tabIndex={t.id === value ? 0 : -1} onClick={() => onChange(t.id)} className={pill(t.id === value)}>
          {t.label}
          <CountPill value={t.count ?? 0} on={t.id === value} />
        </button>
      ))}
    </div>
  );
}

/** Splits a long page into tabs. The open tab is in the address, so a link or a reload comes back to it. */
export function SectionTabs(props: { label: string; sections: readonly PageSection[]; param?: string; search?: string }) {
  return (
    <Suspense fallback={<LoadingRows rows={3} />}>
      <Tabs {...props} />
    </Suspense>
  );
}

function Tabs({ label, sections, param = 'tab', search }: { label: string; sections: readonly PageSection[]; param?: string; search?: string }) {
  const [raw, setRaw] = useUrlFilter(param);
  const first = sections[0]?.id ?? '';
  const now = sections.some((s) => s.id === raw) ? raw : first;
  // A tab that was opened stays in the page, hidden, so text typed in it is not lost.
  const [opened, setOpened] = useState<readonly string[]>([]);
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<FoundSection | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const found = useMemo(() => findSections(sections, query), [sections, query]);
  useEffect(() => {
    setOpened((list) => (list.includes(now) ? list : [...list, now]));
  }, [now]);
  useEffect(() => {
    if (!target || target.id !== now) return;
    const timer = window.setTimeout(() => {
      const words = Array.from(box.current?.querySelectorAll<HTMLElement>('[role="tabpanel"]:not([hidden]) :is(h2, h3, p, label)') ?? []);
      words.find((el) => (el.textContent ?? '').startsWith(target.text))?.scrollIntoView({ block: 'center' });
      setTarget(null);
    }, 50);
    return () => window.clearTimeout(timer);
  }, [target, now]);
  const open = (id: string) => setRaw(id === first ? '' : id);

  return (
    <div ref={box} className="space-y-5">
      {search ? <SearchField label={search} value={query} onChange={setQuery} placeholder="Type a word" /> : null}
      {query.trim() ? (
        <ul className="space-y-1.5" aria-live="polite">
          {found.length === 0 ? <li className="text-sm text-muted-foreground">Nothing here has that word.</li> : null}
          {found.map((f) => (
            <li key={`${f.id}:${f.text}`}>
              <button type="button" className={cn('flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2 text-left text-sm hover:bg-surface-subtle', FOCUS)}
                onClick={() => { setQuery(''); setTarget(f); open(f.id); }}>
                <span className="font-semibold">{f.text}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{f.label}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {sections.length > 1 ? <TabStrip label={label} tabs={sections} value={now} onChange={open} idBase={param} /> : null}
      {sections.filter((s) => s.id === now || opened.includes(s.id)).map((s) => (
        <div key={s.id} role="tabpanel" id={`${param}-panel-${s.id}`} aria-labelledby={`${param}-tab-${s.id}`} hidden={s.id !== now} className="space-y-5">
          {s.content}
        </div>
      ))}
    </div>
  );
}
