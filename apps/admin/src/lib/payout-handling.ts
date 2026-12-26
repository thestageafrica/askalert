import { z } from 'zod';

export const handlingSchema = z.object({
  method: z.enum(['manual', 'automatic']).nullable(),
  handled_by: z.string().nullable(),
  scheduled: z.boolean(),
  handled_at: z.string().nullable(),
  bank_reference: z.string().nullable(),
  /** Only for staff: why the fee was changed, and what the vendor was told. */
  fee_change: z
    .object({
      original_minor: z.number().int().nullable(),
      fee_minor: z.number().int(),
      reason: z.string().nullable(),
      message: z.string().nullable(),
    })
    .nullable()
    .optional(),
});
export type Handling = z.infer<typeof handlingSchema>;
export const handlingMapSchema = z.record(handlingSchema);
export type HandlingMap = z.infer<typeof handlingMapSchema>;

export const NOT_RECORDED = 'Not recorded';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

export function methodLabel(h: Handling | undefined): string {
  if (!h?.method) return NOT_RECORDED;
  return h.method === 'manual' ? 'Manual' : 'Automatic';
}

export function handlerLabel(h: Handling | undefined): string {
  if (h?.scheduled) return 'scheduled run';
  return h?.handled_by ?? NOT_RECORDED;
}

/** The line on a payout card. */
export function handlingText(h: Handling | undefined): string {
  if (!h || (!h.method && !h.handled_by && !h.scheduled)) return 'How it was paid: Not recorded';
  const when = h.handled_at ? day(h.handled_at) : 'date not recorded';
  if (h.method === 'manual') return `Manual payout, handled by ${handlerLabel(h)}, ${when}`;
  if (h.method === 'automatic') return `Automatic payout (bank transfer), released by ${handlerLabel(h)}, ${when}`;
  return `Method not recorded, handled by ${handlerLabel(h)}, ${when}`;
}

const naira = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' });

export function feeChangeText(h: Handling | undefined): string | null {
  const c = h?.fee_change;
  if (!c) return null;
  const from = c.original_minor === null ? 'not recorded' : naira.format(c.original_minor / 100);
  const said = c.message ? ` Vendor was told: ${c.message}` : '';
  return `Fee changed from ${from} to ${naira.format(c.fee_minor / 100)}. Internal reason: ${c.reason ?? NOT_RECORDED}.${said}`;
}

/** The audit log sentence for a payout entry, or null for other entries. */
export function payoutAuditText(
  row: { action: string; actor: string; tableName: string; payload: Record<string, unknown> },
  nameOf: (userId: string) => string | undefined,
): string | null {
  if (row.tableName === 'payouts' && row.action === 'payout_fee_overridden') {
    const why = typeof row.payload.reason === 'string' ? row.payload.reason : NOT_RECORDED;
    return `Payout fee changed by ${nameOf(row.actor) ?? NOT_RECORDED}. Internal reason: ${why}`;
  }
  if (row.tableName !== 'payouts' || !['payout_handled', 'payout_released', 'payout_marked_paid_manually'].includes(row.action)) return null;
  const who = row.actor === 'scheduled run' ? 'scheduled run' : (nameOf(row.actor) ?? NOT_RECORDED);
  if (row.action === 'payout_marked_paid_manually') return `Manual payout marked paid by ${who}`;
  if (row.action === 'payout_released') return `Payout released by ${who}`;
  const method =
    row.payload.method === 'automatic' ? 'Automatic payout (bank transfer)' : row.payload.method === 'manual' ? 'Manual payout' : 'Payout';
  return `${method} ${row.payload.step === 'marked_paid' ? 'marked paid' : 'released'} by ${who}`;
}

/** One CSV cell: quoted, and never read as a formula by a spreadsheet. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
