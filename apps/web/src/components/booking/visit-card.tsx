'use client';

import { visitWhen } from '@askalert/core';
import type { BookingPlan } from '../../lib/app/booking-plan';

function icsHref(plan: BookingPlan, title: string): string | null {
  if (!plan.visit_scheduled_at) return null;
  const start = new Date(plan.visit_scheduled_at);
  if (Number.isNaN(start.getTime())) return null;
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const body = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AskAlert//Visit//EN',
    'BEGIN:VEVENT',
    `UID:${plan.booking_id}-${stamp(start)}@askalert.com`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${title}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(body)}`;
}

function statusOf(plan: BookingPlan): { label: string; tone: 'ok' | 'wait' | 'bad' } {
  if (plan.visit_case_open) return { label: 'Under review', tone: 'wait' };
  const done =
    plan.stages.some((s) => s.key === 'visit' && s.status === 'done') ||
    plan.timeline.some((e) => e.event_key === 'visit_done' || e.event_key === 'viewing_marked');
  if (done && !plan.noshow_outcome && plan.current_stage !== 'cancelled') return { label: 'Done', tone: 'ok' };
  if (plan.noshow_outcome) return { label: 'Missed', tone: 'bad' };
  if (plan.visit_change) return { label: 'Reschedule requested', tone: 'wait' };
  if (plan.arrived_at) return { label: 'Vendor checked in', tone: 'ok' };
  const grace = (plan.checkin_grace_minutes ?? 20) * 60_000;
  if (plan.visit_scheduled_at && Date.now() > new Date(plan.visit_scheduled_at).getTime() + grace) {
    return { label: 'Not checked in yet', tone: 'wait' };
  }
  if ((plan.visit_change_count ?? 0) > 0) return { label: 'Time changed', tone: 'ok' };
  // The time is agreed. The vendor has not checked in, so this is not a confirmed visit yet.
  return { label: 'Scheduled', tone: 'ok' };
}

/** The tracked visit date and time, with its status. Shown to buyer and vendor from the moment it is set. */
export function VisitCard({ plan }: { plan: BookingPlan }) {
  if (!plan.visit_scheduled_at || plan.skip_status === 'completed') return null;
  const when = visitWhen(plan.visit_scheduled_at);
  if (!when) return null;
  const status = statusOf(plan);
  const ics = icsHref(plan, 'AskAlert visit');
  const tone =
    status.tone === 'ok'
      ? 'bg-green-500/15 text-green-700 dark:text-green-400'
      : status.tone === 'wait'
        ? 'bg-orange-500/15 text-orange-text'
        : 'bg-destructive/10 text-destructive';
  return (
    <section aria-label="Visit time" className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">Visit</h2>
          <p className="mt-1 text-lg font-extrabold text-foreground">{when}</p>
          <p className="text-xs text-muted-foreground">Lagos time</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${tone}`}>{status.label}</span>
      </div>
      {plan.visit_change ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {plan.visit_change.proposed_by_role === plan.caller_role ? 'You asked' : 'The other side asked'} to move it to{' '}
          <span className="font-semibold text-foreground">{visitWhen(plan.visit_change.proposed_for)}</span>. The current time stands until it is accepted.
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        {ics ? (
          <a className="inline-flex min-h-11 items-center font-semibold text-orange-text underline" href={ics} download="askalert-visit.ics">
            Add to calendar
          </a>
        ) : null}
        {typeof plan.visit_changes_left === 'number' && plan.current_stage === 'visit' ? (
          <span className="text-xs text-muted-foreground">
            {plan.visit_changes_left > 0 ? `${plan.visit_changes_left} reschedule${plan.visit_changes_left === 1 ? '' : 's'} left` : 'No reschedules left'}
          </span>
        ) : null}
      </div>
    </section>
  );
}
