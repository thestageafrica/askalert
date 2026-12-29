import { TWO_PART_COPY } from '@askalert/core';
import { formatNaira } from '@askalert/payments/browser';
import type { BreakdownSnapshot } from '../../lib/checkout-remote';

function naira(minor: number): string {
  return formatNaira({ amountKobo: minor, currency: 'NGN' });
}

/** The invoice table every invoice shares: line items, the VAT line, the total. */
export function InvoiceLineItems({ breakdown, processingFeeMinor = 0 }: { breakdown: BreakdownSnapshot; processingFeeMinor?: number }) {
  const { line_items, discount_minor, upgrade_credit_minor = 0, reward_discount_minor = 0, vat_enabled, vat_pct, vat_inclusive, vat_minor, vat_label, staged_fee_minor, staged_fee_vat_minor = 0, total_minor } = breakdown;
  return (
    <div className="rounded-xl border border-border overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-muted/40">
            <th className="px-4 py-2.5 text-left font-semibold text-muted-foreground text-xs uppercase tracking-wide">Item</th>
            <th className="px-4 py-2.5 text-right font-semibold text-muted-foreground text-xs uppercase tracking-wide">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {line_items.map((item, i) => (
            <tr key={i}>
              <td className="px-4 py-3 text-foreground">{item.label}</td>
              <td className="px-4 py-3 text-right tabular-nums text-foreground">{naira(item.total_minor)}</td>
            </tr>
          ))}
          {/* The fee for paying in two parts, with its own VAT. */}
          {staged_fee_minor > 0 && (
            <tr>
              <td className="px-4 py-3 text-muted-foreground">
                {TWO_PART_COPY.fee}
                {staged_fee_vat_minor > 0 ? ` (includes ${naira(staged_fee_vat_minor)} VAT)` : ''}
              </td>
              <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">{naira(staged_fee_minor + staged_fee_vat_minor)}</td>
            </tr>
          )}
        </tbody>
        <tfoot className="border-t border-border bg-muted/20">
          {discount_minor > 0 && (
            <tr>
              <td className="px-4 py-2 text-muted-foreground">Discount for paying several months</td>
              <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">−{naira(discount_minor)}</td>
            </tr>
          )}
          {upgrade_credit_minor > 0 && (
            <tr>
              <td className="px-4 py-2 text-muted-foreground">Unused days of your old plan</td>
              <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">−{naira(upgrade_credit_minor)}</td>
            </tr>
          )}
          {reward_discount_minor > 0 && (
            <tr>
              <td className="px-4 py-2 text-muted-foreground">Your Plug Track reward</td>
              <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">−{naira(reward_discount_minor)}</td>
            </tr>
          )}
          {/* VAT line */}
          {vat_enabled && vat_minor > 0 && (
            <tr>
              <td className="px-4 py-2 text-muted-foreground text-xs">
                {vat_label ?? 'VAT'} ({vat_pct}%{vat_inclusive ? ', included in the total' : ', added'})
              </td>
              <td className="px-4 py-2 text-right tabular-nums text-muted-foreground text-xs">{naira(vat_minor)}</td>
            </tr>
          )}
          {/* After VAT: no VAT is applied to it. */}
          {processingFeeMinor > 0 && (
            <tr>
              <td className="px-4 py-2 text-muted-foreground">Payment processing fee</td>
              <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">{naira(processingFeeMinor)}</td>
            </tr>
          )}
          <tr className="border-t border-border">
            <td className="px-4 py-3 font-extrabold text-foreground">Total due</td>
            <td className="px-4 py-3 text-right tabular-nums font-extrabold text-foreground text-base">{naira(total_minor + processingFeeMinor)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

