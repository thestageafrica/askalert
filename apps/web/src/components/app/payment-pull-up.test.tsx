import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PaymentPullUp } from './payment-pull-up';
import { modeBadge } from '../../lib/app/payment-mode';
import { checkoutHref } from '../../lib/app/pull-up';

const render = (sandbox: boolean | null) =>
  renderToStaticMarkup(
    <PaymentPullUp open onOpenChange={() => {}} heading="Cool Air Ltd" subheading="Request ASK-1" amountMinor={4500000} sandbox={sandbox} onConfirm={() => {}} />,
  );

describe('checkout pull-up', () => {
  it('shows "Sandbox" only in sandbox mode, nothing in live mode or while unknown, and never says split', () => {
    expect(render(true)).toContain('Sandbox');
    expect(render(true)).not.toMatch(/split/i);
    expect(render(false)).not.toMatch(/split|Sandbox/i);
    expect(render(null)).not.toMatch(/split|Sandbox/i);
    expect(modeBadge(true)).toBe('Sandbox');
    expect(modeBadge(false)).toBeNull();
  });

  it('never shows a raw database value, the commission or the vendor share', () => {
    for (const mode of [true, false, null]) {
      const html = render(mode);
      expect(html).not.toMatch(/DIRECT_SPLIT|[A-Z]+_[A-Z]+/);
      expect(html).not.toMatch(/commission|payout|vendor share|escrow|\bheld?\b|protected funds|safekeeping|paystack/i);
    }
  });

  it('shows the heading, the request, the total and a 44px button', () => {
    const html = render(false);
    expect(html).toContain('Cool Air Ltd');
    expect(html).toContain('Request ASK-1');
    expect(html).toContain('45,000');
    expect(html).toContain('min-h-11');
  });

  it('the pull-up leads to the invoice page for that payment', () => {
    expect(checkoutHref('abc-1')).toBe('/checkout/?id=abc-1');
  });
});

/** Walk the web sources. */
function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

describe('every place a payment starts goes through the pull-up', () => {
  const root = join(__dirname, '..', '..');
  const hits = files(root)
    .filter((f) => /\/checkout\/\?id=/.test(readFileSync(f, 'utf8')))
    .map((f) => relative(root, f).replace(/\\/g, '/'))
    .sort();

  it('only the invoice page, the pull-up components, plans and credits, club orders, the return screens and read-only invoice links name /checkout/?id=', () => {
    expect(hits).toEqual([
      'app/checkout/page.tsx', // the invoice page itself
      'components/app/club-orders.tsx', // the same, for an order still to pay
      'components/app/credits-view.tsx', // a credit top-up keeps its own flow, as plans do
      'components/app/invoices-view.tsx', // opens an existing invoice to read it
      'components/app/payment-return-view.tsx', // back from paying: reads the invoice
      'components/app/plan-hub.tsx', // plans and credits keep their own flow
      'components/app/purchase-return.tsx', // back from paying for a plan or credit: links the receipt
      'components/booking/closed-booking-card.tsx', // opens an existing invoice to read it
      'components/club/item-view.tsx', // an Ivy Club order goes to its invoice
      'lib/app/pull-up.ts', // where the pull-up leads
      'lib/auth/safe-next.ts', // a pay link survives sign-in (named in its comment); it starts no payment
    ]);
  });

  it('the booking stages, the inspection journey and the quote Book button all use the one checkout sheet, once each', () => {
    const read = (f: string) => readFileSync(join(root, f), 'utf8');
    for (const f of ['components/booking/booking-panel.tsx', 'components/app/inspection-journey.tsx', 'components/app/checkout-sheet.tsx']) {
      expect(read(f).match(/<CheckoutFlow\b/g), f).toHaveLength(1);
    }
    // Nothing else draws a checkout sheet of its own.
    const drawing = files(root).filter((f) => /<PaymentPullUp\b/.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f).replace(/\\/g, '/'));
    expect(drawing).toEqual(['components/app/checkout-flow.tsx']);
    expect(read('lib/app/booking-plan.ts')).not.toMatch(/redirectUrl: `\/checkout/);
  });
});
