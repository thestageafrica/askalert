/** The itemised job price: shape, reading the vendor's rows, and what changed between versions. */
import { z } from 'zod';

const itemSchema = z.object({ name: z.string(), amount_minor: z.number().int() });
const versionSchema = z.object({
  version: z.number().int(),
  status: z.string(),
  items: z.array(itemSchema),
  total_minor: z.number().int(),
  note: z.string().nullable().optional(),
});

export const jobQuoteSchema = versionSchema.extend({
  change_note: z.string().nullable().optional(),
  changes_left: z.number().int().optional(),
  previous: versionSchema.nullable().optional(),
});

export type JobQuoteItem = z.infer<typeof itemSchema>;
export type JobQuote = z.infer<typeof jobQuoteSchema>;

export type QuoteRow = { name: string; amount: string };

/** The rows a vendor typed, as lines in kobo. Empty rows are ignored; a half-filled row is an error. */
export function readQuoteRows(
  rows: QuoteRow[],
  parse: (raw: string) => number | null,
): { ok: true; items: JobQuoteItem[]; total: number } | { ok: false; error: string } {
  const items: JobQuoteItem[] = [];
  for (const row of rows) {
    const name = row.name.trim();
    if (!name && !row.amount.trim()) continue;
    const amount = parse(row.amount);
    if (!name || !amount || amount <= 0) return { ok: false, error: 'Give every item a name and a price.' };
    items.push({ name, amount_minor: amount });
  }
  if (items.length === 0) return { ok: false, error: 'Add at least one item.' };
  return { ok: true, items, total: items.reduce((sum, i) => sum + i.amount_minor, 0) };
}

export type QuoteChange =
  | { kind: 'added'; name: string; amount_minor: number }
  | { kind: 'removed'; name: string; amount_minor: number }
  | { kind: 'price'; name: string; from_minor: number; amount_minor: number };

/** Lines added, removed or repriced since the previous version. A renamed line shows as removed and added. */
export function quoteChanges(previous: JobQuoteItem[], current: JobQuoteItem[]): QuoteChange[] {
  const left = [...previous];
  const out: QuoteChange[] = [];
  const added: JobQuoteItem[] = [];
  const key = (name: string) => name.trim().toLowerCase();
  // Identical lines first, so two lines with the same name are not mistaken for a price change.
  const rest = current.filter((item) => {
    const i = left.findIndex((p) => key(p.name) === key(item.name) && p.amount_minor === item.amount_minor);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
  for (const item of rest) {
    const i = left.findIndex((p) => key(p.name) === key(item.name));
    const before = i >= 0 ? left.splice(i, 1)[0] : undefined;
    if (before) out.push({ kind: 'price', name: item.name, from_minor: before.amount_minor, amount_minor: item.amount_minor });
    else added.push(item);
  }
  return [
    ...out,
    ...added.map((i) => ({ kind: 'added' as const, ...i })),
    ...left.map((i) => ({ kind: 'removed' as const, ...i })),
  ];
}
