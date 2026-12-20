import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InvoiceLineItems } from './invoice-line-items';
import { legacyBreakdown } from '../../lib/app/invoice-fallback';

describe('invoice table', () => {
  it('renders line items, the VAT line and the total, in kobo-exact naira', () => {
    const html = renderToStaticMarkup(
      <InvoiceLineItems
        breakdown={{
          purpose: 'service_payment',
          line_items: [{ label: 'AC servicing', unit_minor: 4500000, quantity: 1, total_minor: 4500000 }],
          subtotal_minor: 4500000, discount_minor: 0, vat_enabled: true, vat_pct: 7.5, vat_inclusive: true,
          vat_minor: 31000, vat_label: 'VAT on AskAlert service fee', net_minor: 4469000, staged_fee_minor: 0,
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
});
