'use client';

/** The parts the account, profile and club pages are made of: pill tabs, a card of rows, a switch and a small status chip. */
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@askalert/ui';
import { MenuIcon, type MenuIconName } from './menu-parts';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
export const PANEL = 'rounded-[1.25rem] border border-border/60 bg-card shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]';

/** The open tab, kept in the address as ?tab= so a link can open it. An unknown name opens the first one. */
export function useTabParam<T extends string>(ids: readonly T[]): [T, (next: T) => void] {
  const asked = useSearchParams().get('tab');
  const found = ids.find((id) => id === asked) ?? (ids[0] as T);
  const [tab, setTab] = useState<T>(found);
  useEffect(() => setTab(found), [found]);
  const choose = useCallback((next: T) => {
    setTab(next);
    const query = new URLSearchParams(window.location.search);
    query.set('tab', next);
    window.history.replaceState(null, '', `?${query.toString()}`);
  }, []);
  return [tab, choose];
}

export function PillTabs<T extends string>({ label, name, tabs, value, onChange }: {
  label: string; name: string; tabs: readonly { id: T; label: string; count?: number }[]; value: T; onChange: (next: T) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  // A tab opened from a link can be past the edge of a small phone.
  useEffect(() => {
    const open = row.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (row.current && open) row.current.scrollLeft = open.offsetLeft - 16;
  }, [value]);
  return (
    <div ref={row} role="tablist" aria-label={label} className="relative -mx-4 flex gap-1.5 overflow-x-auto px-4 py-3 [scrollbar-width:none] lg:mx-0 lg:px-0">
      {tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" id={`${name}-tab-${tab.id}`} aria-selected={value === tab.id} aria-controls={`${name}-panel`} onClick={() => onChange(tab.id)}
          className={cn('min-h-11 shrink-0 rounded-full border px-3 text-[13px] font-bold transition sm:px-4 sm:text-sm', FOCUS,
            value === tab.id ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border bg-card text-foreground hover:border-orange-500/50')}>
          {tab.label}{tab.count ? <span className="ml-1.5 tabular-nums">{tab.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function StatusChip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warning' | 'danger' }) {
  return (
    <span className={cn('inline-flex min-h-6 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs font-bold text-foreground',
      tone === 'good' ? 'border-success/40 bg-success/15' : tone === 'warning' ? 'border-warning/60 bg-warning/20' : tone === 'danger' ? 'border-notice-danger-border bg-notice-danger text-notice-danger-text' : 'border-border bg-card-muted')}>
      {children}
    </span>
  );
}

export function RowCard({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <section aria-label={label} className={cn(PANEL, 'overflow-hidden', className)}><ul className="divide-y divide-border/50">{children}</ul></section>;
}

const ACTION = cn('inline-flex min-h-11 shrink-0 items-center rounded-lg px-1 text-sm font-bold text-orange-text', FOCUS);

/** An icon, a name, a line under it, and what is on the right. With href or onClick and no action word, the whole row is the button. */
export function Row({ icon, label, note, chip, action, href, onClick, busy, children }: {
  icon: MenuIconName; label: string; note?: ReactNode; chip?: ReactNode; action?: string; href?: string; onClick?: () => void; busy?: boolean;
  /** Put on the right in place of an action, or under the row when it is wide. */
  children?: ReactNode;
}) {
  const main = (
    <>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-card-muted text-foreground"><MenuIcon name={icon} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5"><span className="text-sm font-bold text-foreground">{label}</span>{chip}</span>
        {note ? <span className="block break-words text-xs leading-relaxed text-muted-foreground">{note}</span> : null}
      </span>
    </>
  );
  const shape = 'flex min-h-[3.75rem] w-full items-center gap-3 px-3.5 py-2 text-left';
  const arrow = <span aria-hidden className="text-lg leading-none text-muted-foreground">›</span>;
  if (!action && href) return <li><Link href={href} className={cn(shape, 'transition hover:bg-orange-500/5 focus-visible:ring-inset', FOCUS)}>{main}{arrow}</Link></li>;
  if (!action && onClick) return <li><button type="button" disabled={busy} onClick={onClick} className={cn(shape, 'transition hover:bg-orange-500/5 focus-visible:ring-inset disabled:opacity-60', FOCUS)}>{main}{arrow}</button></li>;
  return (
    <li className={shape}>
      {main}
      {action && href ? <Link href={href} aria-label={`${action}: ${label}`} className={ACTION}>{action}</Link> : null}
      {action && !href ? <button type="button" disabled={busy} aria-label={`${action}: ${label}`} onClick={onClick} className={cn(ACTION, 'disabled:opacity-60')}>{action}</button> : null}
      {children}
    </li>
  );
}

/** 44 px to touch around a smaller track. */
export function SwitchButton({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn('flex min-h-11 min-w-12 shrink-0 items-center justify-end rounded-full disabled:opacity-50', FOCUS)}>
      <span className={cn('relative block h-7 w-12 rounded-full transition', checked ? 'bg-orange-500' : 'bg-border')}>
        <span className={cn('absolute top-0.5 size-6 rounded-full bg-surface shadow transition', checked ? 'left-[1.35rem]' : 'left-0.5')} />
      </span>
    </button>
  );
}
