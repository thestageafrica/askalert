'use client';

import { cn } from '@askalert/ui';
import { heroLine, naira, segmentLabel, type Summary } from '../../lib/plug/summary';
import type { TrackStep } from '../../lib/plug/track';

/** Navy in light and dark mode, so the words on it are always the light ones. */
export function PlugHero({ steps, sum }: { steps: readonly TrackStep[]; sum: Summary }) {
  const line = heroLine(sum);
  return (
    <section aria-labelledby="plug-title" className="aa-light rounded-[1.75rem] border border-surface/15 bg-navy-950 p-5 text-surface">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h1 id="plug-title" className="text-xs font-bold uppercase tracking-widest text-orange-400">Plug Track</h1>
        <span className="rounded-full bg-surface/15 px-3 py-1 text-xs font-semibold">{sum.allDone ? 'All rewards reached' : 'Invite and earn credit'}</span>
      </div>
      <p className="mt-3 text-sm text-surface/80">Credit earned</p>
      <p className="text-4xl font-extrabold tabular-nums">{naira(sum.earned)}</p>
      {line ? <p className="mt-1 text-sm text-surface/80">{line}</p> : null}
      {sum.warning ? <p role="status" className="mt-2 text-sm font-bold text-warning">{sum.warning}</p> : null}
      <div role="progressbar" aria-label="Reward steps" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={sum.done} aria-valuetext={`${sum.done} of ${steps.length} steps done`} className="mt-4 flex gap-1.5">
        {steps.map((step) => (
          <div key={step.step} className="min-w-0 flex-1">
            <div className="h-1.5 overflow-hidden rounded-full bg-surface/25">
              <div className={cn('h-full rounded-full bg-orange-500', step.status === 'done' ? 'w-full' : step.status === 'in_progress' ? 'w-1/2' : 'w-0')} />
            </div>
            <p aria-hidden className="mt-1.5 truncate text-[0.6875rem] text-surface/80">{segmentLabel(step)}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
