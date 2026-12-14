import type { ReactNode } from 'react';
import { cn } from '@askalert/ui';

/** A few named steps with the ones reached filled in. */
export function ProgressSteps({ label, steps, current }: { label: string; steps: readonly string[]; current: number }) {
  return (
    <span className="flex gap-1.5" role="img" aria-label={`${label}: ${steps[current] ?? steps[0]}`}>
      {steps.map((step, i) => (
        <span key={step} aria-hidden className="min-w-0 flex-1">
          <span className={cn('block h-1.5 rounded-full', i <= current ? 'bg-orange-500' : 'bg-border')} />
          <span
            className={cn(
              'mt-1 block truncate text-[10px] leading-tight',
              i === current ? 'font-extrabold text-orange-text' : i < current ? 'font-semibold text-foreground' : 'text-muted-foreground',
            )}
          >
            {step}
          </span>
        </span>
      ))}
    </span>
  );
}

export type ListFact = { label: string; value: string | null | undefined };

/**
 * What one row of a list says: what it is, where it stands, the facts, and what happens next.
 * Built from spans so it can sit inside a link or a button.
 */
export function ListCardBody({
  eyebrow,
  title,
  badge,
  facts,
  progress,
  note,
  actionNeeded = false,
  openLabel = 'Open',
}: {
  eyebrow: string;
  title: string;
  badge?: ReactNode;
  facts: ListFact[];
  progress?: { label: string; steps: readonly string[]; current: number } | null;
  note: string;
  /** Marks the note as something the reader has to do. */
  actionNeeded?: boolean;
  openLabel?: string;
}) {
  const shown = facts.filter((f) => f.value);
  return (
    <span className="block space-y-3">
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate text-[11px] font-bold uppercase tracking-wide text-orange-text">{eyebrow}</span>
          <span className="mt-0.5 block break-words text-base font-extrabold leading-snug text-foreground">{title}</span>
        </span>
        {badge ? <span className="shrink-0">{badge}</span> : null}
      </span>
      {shown.length > 0 ? (
        <span className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2">
          {shown.map((fact) => (
            <span key={fact.label} className="block min-w-0 rounded-xl bg-card-muted px-3 py-2">
              <span className="block text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{fact.label}</span>
              <span className="mt-0.5 block break-words text-sm font-bold text-foreground">{fact.value}</span>
            </span>
          ))}
        </span>
      ) : null}
      {progress ? <ProgressSteps {...progress} /> : null}
      <span
        className={cn(
          'flex items-center justify-between gap-3 rounded-xl px-3 py-2',
          actionNeeded ? 'border border-orange-500/40 bg-orange-500/10' : 'border border-border/60',
        )}
      >
        <span className={cn('min-w-0 text-sm', actionNeeded ? 'font-extrabold text-foreground' : 'text-muted-foreground')}>{note}</span>
        <span className="shrink-0 text-xs font-bold text-orange-text">{openLabel} ›</span>
      </span>
    </span>
  );
}

/** A heading with the number of rows under it. */
export function ListSection({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <section aria-label={title} className="space-y-3">
      <h2 className="flex items-center gap-2 text-sm font-extrabold text-foreground">
        {title}
        <span className="rounded-full bg-card-muted px-2 py-0.5 text-xs font-bold text-muted-foreground">{count}</span>
      </h2>
      {children}
    </section>
  );
}

export const listCardClass =
  'block w-full rounded-[1.4rem] border border-border/60 bg-card p-4 text-left shadow-sm transition hover:border-orange-500/40 ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500';
