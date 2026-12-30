import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RefundRulesState, RefundRulesTarget } from '../../lib/app/refund-rules';

const asked: (RefundRulesTarget | null)[] = [];
let answer: RefundRulesState = { status: 'none' };
vi.mock('../../lib/app/refund-rules', () => ({
  useRefundRules: (target: RefundRulesTarget | null) => {
    asked.push(target);
    return answer;
  },
}));

const { RefundRules } = await import('./refund-rules');
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

beforeEach(() => {
  asked.length = 0;
  answer = { status: 'ready', rules: ['Cancel at least 24 hours before the visit.'], vatNote: 'VAT (7.5%, included in the total).' };
});

describe('refund rules before paying', () => {
  it('lists the server sentences, the VAT note and a link to the Terms', () => {
    const html = renderToStaticMarkup(<RefundRules target={{ paymentId: 'p1' }} />);
    expect(html).toContain('Refunds and cancellations');
    expect(html).toContain('Cancel at least 24 hours before the visit.');
    expect(html).toContain('VAT (7.5%, included in the total).');
    expect(html).toContain('href="/terms/"');
    expect(asked).toEqual([{ paymentId: 'p1' }]);
  });

  it('says so when they cannot load, and shows nothing when there are none', () => {
    answer = { status: 'failed' };
    expect(renderToStaticMarkup(<RefundRules target={{ quoteId: 'q1' }} />)).toContain('could not load the refund rules');
    answer = { status: 'none' };
    expect(renderToStaticMarkup(<RefundRules target={null} />)).toBe('');
  });

  it('the checkout page puts them above the Pay button', () => {
    const page = read('../../app/checkout/page.tsx');
    const rules = page.indexOf('<RefundRules target={{ paymentId: invoice.id }} />');
    expect(rules).toBeGreaterThan(-1);
    expect(rules).toBeLessThan(page.indexOf('onClick={() => void handlePay()}\n'.trim()));
  });

  it('both steps of the checkout sheet have them, and the sheet draws them before its button', () => {
    const flow = read('./checkout-flow.tsx');
    expect(flow).toContain('<RefundRules target={{ paymentId }} />');
    expect(flow).toContain("<RefundRules target={target && 'quoteId' in target ? { quoteId: target.quoteId } : null} />");
    const sheet = read('./payment-pull-up.tsx');
    expect(sheet.indexOf('{children}')).toBeGreaterThan(-1);
    expect(sheet.indexOf('{children}')).toBeLessThan(sheet.indexOf('onClick={onConfirm}'));
  });
});
