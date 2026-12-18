/** The one shape a web quote travels in: lines, total, note, validity. Old quotes still read. */
import type { JobQuoteItem } from './job-quote';

export const DEFAULT_VALID_HOURS = 48;
export const MAX_VALID_HOURS = 24 * 30;

export type QuoteSubmission = { items: JobQuoteItem[]; note: string; validHours: number };

/** Hours as typed. Empty means the default; anything below 1 or above 30 days is an error. */
export function readValidHours(raw: string): { ok: true; hours: number } | { ok: false; error: string } {
  const text = raw.trim();
  if (!text) return { ok: true, hours: DEFAULT_VALID_HOURS };
  if (!/^\d{1,4}$/.test(text)) return { ok: false, error: 'Enter the validity in whole hours.' };
  const hours = Number(text);
  if (hours < 1 || hours > MAX_VALID_HOURS) return { ok: false, error: `Validity must be 1 to ${MAX_VALID_HOURS} hours.` };
  return { ok: true, hours };
}

/** What goes in `breakdown` for a job price: the lines, the validity, and nothing else. */
export function jobPriceBreakdown(items: JobQuoteItem[], validHours: number): Record<string, unknown> {
  return { lines: items.map((i) => ({ name: i.name, amount_minor: i.amount_minor })), validHours };
}

/**
 * The terms a vendor typed on WhatsApp (what is included, when they can start, conditions). The database replaces a quote's
 * terms with whatever a revision carries, and the web form has no field for them, so a web revision hands them back
 * unchanged instead of wiping them.
 */
export function quoteTerms(breakdown: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!breakdown) return out;
  if (typeof breakdown.includesMaterials === 'boolean') out.includesMaterials = breakdown.includesMaterials;
  if (typeof breakdown.includesTransport === 'boolean') out.includesTransport = breakdown.includesTransport;
  if (typeof breakdown.earliestAvailability === 'string' && breakdown.earliestAvailability) out.earliestAvailability = breakdown.earliestAvailability;
  if (typeof breakdown.conditions === 'string' && breakdown.conditions) out.conditions = breakdown.conditions;
  return out;
}

/** An inspection offer carries the visit time and the validity; the fee is its amount. */
export function inspectionBreakdown(visitAt: string, validHours: number): Record<string, unknown> {
  return { visitAt, validHours };
}

/**
 * The lines in a stored breakdown. Reads the current shape ({lines: [...]}) and the older itemised
 * shape ({"Labour": 150000}); anything else, such as a single price or an inspection offer, has none.
 */
export function readBreakdownLines(breakdown: Record<string, unknown> | null | undefined): JobQuoteItem[] {
  if (!breakdown) return [];
  const lines = breakdown.lines;
  if (Array.isArray(lines)) {
    return lines.flatMap((line) => {
      const row = line as { name?: unknown; amount_minor?: unknown };
      return typeof row.name === 'string' && Number.isInteger(row.amount_minor) && (row.amount_minor as number) > 0
        ? [{ name: row.name, amount_minor: row.amount_minor as number }]
        : [];
    });
  }
  const reserved = new Set(['visitAt', 'validHours', 'slotLabel', 'lines']);
  return Object.entries(breakdown).flatMap(([name, value]) =>
    !reserved.has(name) && Number.isInteger(value) && (value as number) > 0 ? [{ name, amount_minor: value as number }] : [],
  );
}
