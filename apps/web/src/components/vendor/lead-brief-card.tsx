import { summaryLines } from '../../lib/readable';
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

/** What the buyer said, in short lines, without what the page already shows (the title, the area and the date). */
export function buyerSaid(summary: string, shown: { title: string; area: string | null; category: string; problem?: string }): string[] {
  const known = [shown.title, shown.area, shown.category].filter(Boolean).map((text) => (text ?? '').toLowerCase());
  return summaryLines(summary).filter((line) => {
    const text = line.toLowerCase();
    if (known.includes(text) || text.startsWith('needed:')) return false;
    return !(shown.problem && text === `problem: ${shown.problem.toLowerCase()}`);
  });
}

export function LeadWords({ brief, lines }: { brief?: LeadBrief; lines: readonly string[] }) {
  const inspectionWhen = briefWhen(brief?.inspectionDate, brief?.inspectionTime) ?? brief?.preferredSlots ?? null;
  const asked = brief?.inspectionRequested === true;
  const oldPreference = brief?.inspectionRequested === undefined && Boolean(brief?.preferredSlots);
  if (!brief?.problem && lines.length === 0 && !asked && !oldPreference) return null;
  return (
    <section aria-labelledby="buyer-said" className="space-y-2">
      <h3 id="buyer-said" className="text-base font-extrabold text-foreground">What the buyer said</h3>
      {brief?.problem ? <p className="whitespace-pre-line break-words text-base text-foreground">{brief.problem}</p> : null}
      {lines.length > 0 ? <ul className="space-y-1 text-sm leading-relaxed text-foreground">{lines.map((line) => <li key={line} className="break-words">{line}</li>)}</ul> : null}
      {asked || oldPreference ? <p className="rounded-2xl bg-orange-500/10 px-3 py-2 text-sm font-bold text-foreground">{asked ? inspectionLine(inspectionWhen) : `Preferred time: ${inspectionWhen}`}</p>
        : brief?.inspectionRequested === false ? <p className="text-sm text-muted-foreground">Did not ask for an inspection.</p> : null}
    </section>
  );
}
