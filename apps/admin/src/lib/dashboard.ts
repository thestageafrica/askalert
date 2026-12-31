import { countOf } from '@askalert/core';
import { z } from 'zod';

const total = z.object({ now: z.number().nullable(), before: z.number().nullable(), days: z.record(z.string(), z.number()) });
const part = z.object({ slug: z.string(), n: z.number() });
/** Finance gets the money totals and its own waiting work, so everything else can be missing. */
export const dashboardSchema = z.object({
  from: z.string(), to: z.string(), today: z.string(), before_from: z.string(), updated_at: z.string().nullable(), history_at: z.string().nullable(),
  totals: z.record(z.string(), total),
  categories: z.array(part).optional(),
  areas: z.array(part).optional(),
  first_quote: z.object({ now: z.number().nullable(), before: z.number().nullable() }).optional(),
  waiting: z.array(part.extend({ vendors: z.number() })).optional(),
  window: z.object({ open: z.number(), ending: z.number(), ending_hours: z.number(), closed: z.number(), taps: z.number() }).optional(),
  attention: z.record(z.string(), z.number()),
});
export type Dashboard = z.infer<typeof dashboardSchema>;
export type Total = z.infer<typeof total>;
export type Range = { from: string; to: string };

export const lagosToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(now);
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function daysIn({ from, to }: Range): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 366; d = addDays(d, 1)) out.push(d);
  return out;
}

export const PRESETS = [{ id: 'today', label: 'Today', days: 1 }, { id: '7', label: '7 days', days: 7 }, { id: '30', label: '30 days', days: 30 }] as const;
export const presetRange = (days: number, today: string): Range => ({ from: addDays(today, 1 - days), to: today });

/** Why a custom range cannot be used, or null. */
export function rangeProblem({ from, to }: Range, today: string): string | null {
  if (!from || !to) return 'Choose both days.';
  if (from > to) return 'The first day must come before the last.';
  if (to > today) return 'The last day cannot be after today.';
  return addDays(from, 365) < to ? 'Choose a year or less.' : null;
}

/** One number for each day, with noughts for empty days. */
export const series = (t: Total | undefined, days: string[]): number[] => days.map((d) => t?.days[d] ?? 0);
export const showDay = (day: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

type Change = { text: string; good: boolean | null };
/** The change against the period before. `upIsGood` false for things like refunds. */
export function change(t: Pick<Total, 'now' | 'before'>, upIsGood = true): Change {
  if (t.before === null || t.now === null) return { text: 'No earlier number yet', good: null };
  if (t.now === t.before) return { text: 'No change', good: null };
  const up = t.now > t.before;
  const text = t.before === 0 ? 'Up from 0' : `${up ? 'Up' : 'Down'} ${Math.round((Math.abs(t.now - t.before) / t.before) * 100)}%`;
  return { text, good: up === upIsGood };
}

export function minutesText(minutes: number | null): string {
  if (minutes === null) return 'None yet';
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = minutes / 60;
  return hours < 48 ? countOf(Math.round(hours * 10) / 10, 'hour') : `${Math.round(hours / 24)} days`;
}

export type FunnelStep = { label: string; n: number; lost: number | null };
export function funnel(d: Dashboard): FunnelStep[] {
  const steps: Array<[string, string]> = [['Requests', 'requests'], ['Got a quote', 'quoted'], ['Booked', 'booked'], ['Completed', 'done']];
  return steps.map(([label, key], i) => {
    const n = d.totals[key]?.now ?? 0;
    const earlier = i === 0 ? 0 : (d.totals[steps[i - 1]![1]]?.now ?? 0);
    return { label, n, lost: i === 0 || earlier === 0 ? null : Math.round(((earlier - n) / earlier) * 100) };
  });
}

/** The biggest few, and the rest as one line. */
export function topParts(parts: Array<{ slug: string; n: number }>, keep = 7): Array<{ slug: string; n: number }> {
  if (parts.length <= keep + 1) return parts;
  return [...parts.slice(0, keep), { slug: 'others', n: parts.slice(keep).reduce((sum, p) => sum + p.n, 0) }];
}

export const ATTENTION: ReadonlyArray<{ key: string; label: string; href: string }> = [
  { key: 'vendors', label: 'Vendors waiting for review', href: '/vendors/?status=pending_review' },
  { key: 'media', label: 'Media being checked', href: '/media-checks/' },
  { key: 'disputes', label: 'Open disputes', href: '/disputes/' },
  { key: 'refund_requests', label: 'Refund requests to decide', href: '/disputes/' },
  { key: 'refunds', label: 'Refunds not finished', href: '/payments/#refunds' },
  { key: 'payouts', label: 'Payouts stopped for a check', href: '/payouts/#release-queue' },
  { key: 'health', label: 'Health parts that are red', href: '/health/' },
  { key: 'templates', label: 'WhatsApp templates refused or stopped', href: '/templates/' },
];

const kept = new Map<string, { at: number; data: Dashboard }>();
export const KEEP_MS = 5 * 60_000;
export function keptDashboard(key: string, now = Date.now()): Dashboard | null {
  const hit = kept.get(key);
  return hit && now - hit.at < KEEP_MS ? hit.data : null;
}
export function keepDashboard(key: string, data: Dashboard, now = Date.now()): void {
  if (kept.size > 20) kept.clear();
  kept.set(key, { at: now, data });
}
