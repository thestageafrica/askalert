'use client';

import { useState } from 'react';
import { cn } from '@askalert/ui';
import { STAGE_COPY, stageCopy, phoneSegments, type BookingPlan, type BookingStage } from '../../lib/app/booking-plan';

const segmentTone: Record<BookingStage['status'], string> = {
  done: 'bg-orange-500',
  current: 'bg-orange-500 shadow-[0_0_12px_var(--glow-orange)]',
  upcoming: 'bg-border',
  skipped: 'border-2 border-dashed border-border bg-transparent',
};

/**
 * Stage bar. Segments come from the server's stage plan; nothing is added or removed here.
 * Wide screens show every stage; phones show the six groups. Tap a segment for one sentence.
 */
export function StageBar({ plan }: { plan: BookingPlan }) {
  const [open, setOpen] = useState<string | null>(plan.current_stage);
  const phone = phoneSegments(plan.stages, plan.viewing);
  const explain = (key: string) => (stageCopy(key, plan.viewing) ?? STAGE_COPY.request_sent!).explain(plan);

  const wide = plan.stages.map((s) => ({ id: s.key, label: stageCopy(s.key, plan.viewing)?.label ?? 'Step', status: s.status, key: s.key }));
  const narrow = phone.map((s) => ({ id: s.id, label: s.label, status: s.status, key: s.stageKey }));

  const Bar = ({ items, className }: { items: typeof wide; className: string }) => (
    <ol className={cn('gap-2', className)} aria-label="Booking progress">
      {items.map((item) => (
        <li key={item.id} className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setOpen(item.key)}
            aria-current={item.status === 'current' ? 'step' : undefined}
            aria-label={`${item.label}: ${item.status === 'skipped' ? 'skipped' : item.status}`}
            className="flex min-h-11 w-full flex-col items-stretch justify-center gap-1.5 text-center"
          >
            <span className={cn('block h-1.5 w-full rounded-full', segmentTone[item.status])} />
            <span
              className={cn(
                'truncate text-[10px] font-semibold leading-tight',
                item.status === 'current' ? 'font-extrabold text-orange-text' : item.status === 'upcoming' ? 'text-muted-foreground' : 'text-foreground',
              )}
            >
              {item.status === 'skipped' ? `${item.label} (skipped)` : item.label}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );

  return (
    <section className="rounded-[1.35rem] border border-border/60 bg-card p-3 shadow-sm">
      <Bar items={narrow} className="flex md:hidden" />
      <Bar items={wide} className="hidden md:flex" />
      {open ? (
        <p className="mt-2 border-t border-border/60 pt-2 text-xs text-muted-foreground" aria-live="polite">
          {explain(open)}
        </p>
      ) : null}
    </section>
  );
}
