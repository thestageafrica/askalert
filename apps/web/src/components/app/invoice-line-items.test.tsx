import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InvoiceLineItems } from './invoice-line-items';
import { legacyBreakdown } from '../../lib/app/invoice-fallback';
import { invoiceTotals } from '../../lib/checkout-remote';

describe('invoice table', () => {
  it('renders line items, the VAT line and the total, in kobo-exact naira', () => {
    const html = renderToStaticMarkup(
      <InvoiceLineItems
        breakdown={{
          purpose: 'service_payment',
          line_items: [{ label: 'AC servicing', unit_minor: 4500000, quantity: 1, total_minor: 4500000 }],
          subtotal_minor: 4500000, discount_minor: 0, vat_enabled: true, vat_pct: 7.5, vat_inclusive: true,
          vat_minor: 31000, vat_label: 'VAT on AskAlert service fee', net_minor: 4469000, staged_fee_minor: 0,
    staged_fee_vat_minor: 0,
          total_minor: 4500000, currency: 'NGN',
        }}
      />,
    );
    expect(html).toContain('AC servicing');
    expect(html).toContain('VAT on AskAlert service fee');
    expect(html).toContain('Total due');
    expect(html).toContain('45,000');
    expect(html).toContain('310');
  });

  it('an older payment with no snapshot still shows one line and the total, with no invented VAT', () => {
    const html = renderToStaticMarkup(<InvoiceLineItems breakdown={legacyBreakdown('Service payment', 'booking', 4500000)} />);
    expect(html).toContain('Service payment');
    expect(html).toContain('Total due');
    expect(html).toContain('45,000');
    expect(html).not.toContain('VAT');
  });

  it('a paid invoice: the fee is a line above the total, and the lines add up to the headline figure', () => {
    const breakdown = legacyBreakdown('Inspection fee', 'booking', 1015000);
    const { totalMinor, feeMinor } = invoiceTotals({ breakdown, paid_total_minor: 1037302, processing_fee_minor: 22302 });
    expect(totalMinor).toBe(1037302);
    expect(breakdown.line_items.reduce((s, l) => s + l.total_minor, 0) + feeMinor).toBe(totalMinor);
    const html = renderToStaticMarkup(<InvoiceLineItems breakdown={breakdown} processingFeeMinor={feeMinor} />);
    expect(html.indexOf('Payment processing fee')).toBeGreaterThan(-1);
    expect(html.indexOf('Payment processing fee')).toBeLessThan(html.indexOf('Total due'));
    expect(html.slice(html.indexOf('Total due'))).toContain('10,373.02');
  });

  it('a plan bought with a reward shows the money off above the total', () => {
    const breakdown = { ...legacyBreakdown('Starter plan, 1 month', 'buyer_starter', 200000), reward_discount_minor: 100000 };
    const html = renderToStaticMarkup(<InvoiceLineItems breakdown={breakdown} />);
    expect(html).toMatch(/Your Plug Track reward.*−₦1,000.*Total due/s);
    expect(renderToStaticMarkup(<InvoiceLineItems breakdown={legacyBreakdown('Starter plan', 'buyer_starter', 300000)} />)).not.toContain('Plug Track');
  });

  it('an unpaid invoice keeps the price as its total', () => {
    expect(invoiceTotals({ breakdown: legacyBreakdown('Inspection fee', 'booking', 1015000) })).toEqual({ totalMinor: 1015000, feeMinor: 0 });
  });
});
