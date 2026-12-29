import type { ReactNode } from 'react';
import { cn } from '@askalert/ui';

/** One answer to a question: a big button that says whether it is picked. */
export function Choice({ on, onPick, children, note }: { on: boolean; onPick: () => void; children: ReactNode; note?: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPick}
      className={cn('flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 motion-safe:active:scale-[0.99]',
        on ? 'border-orange-500 bg-orange-500/10' : 'border-border bg-card-muted hover:border-orange-500/50')}>
      <span className="min-w-0">
        <span className="block text-base font-extrabold text-foreground">{children}</span>
        {note ? <span className="mt-0.5 block text-sm text-muted-foreground">{note}</span> : null}
      </span>
      <span aria-hidden className={cn('flex size-6 shrink-0 items-center justify-center rounded-full border text-sm font-bold', on ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border text-transparent')}>✓</span>
    </button>
  );
}

/** A quick pick, for a day, a time or a place. */
export function QuickPick({ on, onPick, children }: { on: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPick}
      className={cn('min-h-11 rounded-full border px-4 text-sm font-bold text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', on ? 'border-orange-500 bg-orange-500/15' : 'border-border bg-card hover:border-orange-500/50')}>
      {children}
    </button>
  );
}
