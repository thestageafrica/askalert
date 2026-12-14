'use client';

import { useEffect, useState } from 'react';
import type { BookingPlan } from '../../lib/app/booking-plan';
import { formatElapsed } from '../../lib/app/job-time';

/** When the job started and how long it has taken. The count stops when the work is marked done. */
export function JobTimeCard({ plan }: { plan: BookingPlan }) {
  const startedAt = plan.job_started_at ?? null;
  const finishedAt = plan.job_finished_at ?? null;
  const running = Boolean(startedAt) && !finishedAt && plan.current_stage === 'service';
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [running]);

  // A booking that closed without the work being marked done has no time to show.
  if (!startedAt || (!running && !finishedAt)) return null;
  const end = finishedAt ? Date.parse(finishedAt) : now;
  return (
    <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">
        {running ? 'Time on the job' : 'Time the job took'}
      </h2>
      <p className="mt-1 text-2xl font-extrabold tabular-nums text-foreground">
        {formatElapsed(end - Date.parse(startedAt))}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        Started{' '}
        <time dateTime={startedAt}>
          {new Date(startedAt).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
        </time>
      </p>
    </section>
  );
}
