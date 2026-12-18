import type { LeadBrief } from '../../lib/vendor/types';

/** "2026-12-17" and "10:30" as "Thu 17 Dec 2026, 10:30". The values are Lagos local. */
export function briefWhen(date: string | undefined, time: string | undefined): string | null {
  if (!date) return time ?? null;
  const d = new Date(`${date}T00:00:00Z`);
  const day = Number.isNaN(d.getTime())
    ? date
    : new Intl.DateTimeFormat('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
  return time ? `${day}, ${time}` : day;
}

/** The one line a vendor reads about an inspection: "Inspection first requested, preferred Thu 17 Dec 2026, 10:30". */
export function inspectionLine(when: string | null): string {
  return when ? `Inspection first requested, preferred ${when}` : 'Inspection first requested';
}

/** What the buyer wrote, when they want the job, and whether they asked for an inspection. */
export function LeadBriefCard({ brief }: { brief: LeadBrief }) {
  const jobWhen = briefWhen(brief.jobDate, brief.jobTime);
  const inspectionWhen = briefWhen(brief.inspectionDate, brief.inspectionTime) ?? brief.preferredSlots ?? null;
  const asked = brief.inspectionRequested === true;
  const oldPreference = brief.inspectionRequested === undefined && Boolean(brief.preferredSlots);
  if (!brief.problem && !jobWhen && brief.inspectionRequested === undefined && !oldPreference) return null;
  return (
    <section aria-label="From the buyer" className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <h3 className="text-xs font-bold uppercase tracking-wide text-orange-text">From the buyer</h3>
      {brief.problem ? (
        <p className="mt-2 whitespace-pre-line break-words text-base font-semibold text-foreground">{brief.problem}</p>
      ) : null}
      {asked || oldPreference ? (
        <div className="mt-3 rounded-2xl border border-orange-500/40 bg-orange-500/10 px-3 py-2">
          <p className="text-sm font-extrabold text-foreground">{asked ? inspectionLine(inspectionWhen) : 'Preferred time'}</p>
          {!asked && inspectionWhen ? <p className="text-sm text-foreground">{inspectionWhen}</p> : null}
        </div>
      ) : brief.inspectionRequested === false ? (
        <p className="mt-3 text-sm text-muted-foreground">Did not ask for an inspection.</p>
      ) : null}
      {jobWhen ? (
        <p className="mt-3 text-sm text-muted-foreground">
          Wants the job: <span className="font-semibold text-foreground">{jobWhen}</span>
        </p>
      ) : null}
    </section>
  );
}
