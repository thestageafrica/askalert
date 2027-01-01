import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Processing } from '../../lib/app/processing-fee';
import { ProcessingFee } from './processing-fee';

const before: Processing = {
  ok: true,
  status: 'pending',
  price_minor: 1522500,
  fee_minor: null,
  total_minor: null,
  options: [
    { group: 'local', fee_minor: 33486, total_minor: 1555986, methods: ['card', 'banktransfer', 'ussd'], transfer_unavailable: false },
    { group: 'international', fee_minor: 82830, total_minor: 1605330, methods: ['card'], transfer_unavailable: false },
  ],
};

describe('payment processing fee', () => {
  it('offers both choices with their totals and says why one costs more', () => {
    const html = renderToStaticMarkup(<ProcessingFee processing={before} onChange={() => undefined} />);
    expect(html).toContain('Payment processing fee');
    expect(html).toContain('Local payment (Nigerian card, bank transfer, USSD)');
    expect(html).toContain('International card or wallet');
    expect(html).toContain('₦15,559.86');
    expect(html).toContain('₦16,053.30');
    expect(html).toContain('It is not part of the vendor');
    expect(html).toContain('International cards cost more to process');
    expect(html).not.toMatch(/commission|escrow/i);
  });

  it('shows what a refund does with the chosen fee, as the payment says it, both ways', () => {
    const say = (line: string | null) => renderToStaticMarkup(<ProcessingFee processing={{ ...before, options: [{ ...before.options[0]!, refund_line: line }] }} onChange={() => undefined} />);
    expect(say('If you are refunded, the ₦334.86 payment processing fee is not returned.')).toContain('fee is not returned.');
    expect(say('The ₦334.86 payment processing fee is refunded.')).toContain('fee is refunded.');
    expect(say(null)).not.toMatch(/refunded|returned/);
  });

  it('warns when the amount is too large for bank transfer', () => {
    const big = { ...before, options: [{ ...before.options[0]!, transfer_unavailable: true }] };
    expect(renderToStaticMarkup(<ProcessingFee processing={big} />)).toContain('Bank transfer is not offered');
  });

  it('shows the charged fee on a receipt, and nothing when there was none', () => {
    const paid = { ...before, status: 'paid', options: [], fee_minor: 33486, total_minor: 1555986 };
    expect(renderToStaticMarkup(<ProcessingFee processing={paid} />)).toContain('₦334.86');
    expect(renderToStaticMarkup(<ProcessingFee processing={{ ...paid, fee_minor: 0 }} />)).toBe('');
  });
});
