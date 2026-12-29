import type { BreakdownSnapshot } from '../checkout-remote';

/**
 * Older payments (before the invoice snapshot) have no line items. The invoice page still shows what
 * was charged: one line and the total, from the payment row. No VAT line, because none was added.
 */
export function legacyBreakdown(label: string, purpose: string, totalMinor: number): BreakdownSnapshot {
  return {
    purpose,
    line_items: [{ label, unit_minor: totalMinor, quantity: 1, total_minor: totalMinor }],
    subtotal_minor: totalMinor,
    discount_minor: 0,
    vat_enabled: false,
    vat_pct: 0,
    vat_inclusive: false,
    vat_minor: 0,
    net_minor: totalMinor,
    staged_fee_minor: 0,
    staged_fee_vat_minor: 0,
    total_minor: totalMinor,
    currency: 'NGN',
  };
}
