'use client';

import { useState } from 'react';
import { Sheet, cn } from '@askalert/ui';
import { rewardAmount, stepLine, stepRules } from '../../lib/plug/summary';
import { progressText, requirement, type Track, type TrackStep } from '../../lib/plug/track';

const RING = 2 * Math.PI * 16;

function StepIcon({ step }: { step: TrackStep }) {
  if (step.status === 'in_progress') {
    return (
      <span className="relative flex size-10 shrink-0 items-center justify-center text-xs font-extrabold tabular-nums text-foreground">
        <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90" fill="none" strokeWidth="3" aria-hidden>
          <circle cx="18" cy="18" r="16" className="stroke-border" />
          {step.have > 0 ? <circle cx="18" cy="18" r="16" className="stroke-orange-500" strokeLinecap="round" strokeDasharray={`${(RING * step.have) / step.need} ${RING}`} /> : null}
        </svg>
        <span aria-hidden>{step.have}/{step.need}</span>
        <span className="sr-only">In progress, {progressText(step)}.</span>
      </span>
    );
  }
  const done = step.status === 'done';
  return (
    <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', done ? 'bg-success/15 text-success' : 'bg-card-muted text-muted-foreground')}>
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {done ? <path d="m5 12.5 4.5 4.5L19 7.5" /> : <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>}
      </svg>
      <span className="sr-only">{done ? 'Done.' : 'Locked.'}</span>
    </span>
  );
}

export function PlugRewards({ track }: { track: Track }) {
  const [open, setOpen] = useState<number | null>(null);
  const shown = track.steps.find((step) => step.step === open);
  return (
    <section aria-labelledby="plug-rewards" className="rounded-[1.5rem] border border-border/60 bg-card p-5">
      <h2 id="plug-rewards" className="text-base font-extrabold text-foreground">Your rewards</h2>
      <ol className="-mx-2 mt-2">
        {track.steps.map((step) => (
          <li key={step.step} aria-current={step.step === track.next ? 'step' : undefined}>
            <button type="button" aria-haspopup="dialog" onClick={() => setOpen(step.step)} className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
              <StepIcon step={step} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-foreground">{requirement(step)}</span>
                <span className="block text-xs text-muted-foreground">{stepLine(step)}</span>
              </span>
              <span className={cn('shrink-0 text-right text-sm font-extrabold tabular-nums', step.status === 'locked' ? 'text-muted-foreground' : 'text-foreground')}>
                {step.rewards.map((reward) => <span key={reward.kind} className="block">{rewardAmount(reward)}</span>)}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <Sheet open={shown !== undefined} onOpenChange={(next) => { if (!next) setOpen(null); }} title={shown ? requirement(shown) : ''}>
        {shown ? (
          <div className="space-y-3 text-sm text-foreground">
            {shown.rewards.length ? <p className="text-lg font-extrabold">{shown.rewards.map((reward) => reward.text).join(' and ')}</p> : null}
            <p className="font-semibold">{stepLine(shown)}</p>
            <ul className="list-disc space-y-2 pl-5">{stepRules(shown, track).map((rule) => <li key={rule}>{rule}</li>)}</ul>
          </div>
        ) : null}
      </Sheet>
    </section>
  );
}
