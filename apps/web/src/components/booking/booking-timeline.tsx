'use client';

import { timelineLines, type BookingPlan } from '../../lib/app/booking-plan';

/** Timeline from booking_events: a name, an amount and an actor in each line, no repeats. */
export function BookingTimeline({ plan, vendorName }: { plan: BookingPlan; vendorName?: string }) {
  const lines = timelineLines(plan, vendorName);
  if (lines.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing has happened on this booking yet.</p>;
  }
  return (
    <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">Timeline</h2>
      <ol className="mt-3 space-y-2">
        {lines.map((line) => (
          <li key={line.id} className="flex items-start justify-between gap-3 text-sm">
            <span className="font-medium text-foreground">{line.text}</span>
            <time dateTime={line.at} className="shrink-0 text-xs text-muted-foreground">
              {new Date(line.at).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </time>
          </li>
        ))}
      </ol>
    </section>
  );
}
