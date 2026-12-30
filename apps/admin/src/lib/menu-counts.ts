import { z } from 'zod';

const numbers = z.record(z.string(), z.number().int().nonnegative());
export const menuCountsSchema = z.object({ waiting: numbers, fresh: numbers, disputes: numbers });
export type MenuCounts = z.infer<typeof menuCountsSchema>;

export const NO_COUNTS: MenuCounts = { waiting: {}, fresh: {}, disputes: {} };
/** Pages whose number means "new since you last opened it". Opening one clears its number for this person only. */
export const FRESH_PAGES: readonly string[] = ['/requests', '/bookings', '/users'];

export function menuCount(counts: MenuCounts, href: string): number {
  return counts.waiting[href] ?? counts.fresh[href] ?? 0;
}

/** What a screen reader says after the page name. */
export function menuCountWords(counts: MenuCounts, href: string): string {
  const n = menuCount(counts, href);
  return n === 0 ? '' : FRESH_PAGES.includes(href) ? `${n} new` : `${n} waiting`;
}
