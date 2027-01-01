import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { publicPlansSchema, type PublicPlans } from '../../lib/public-plans';
import { chatExplainer, plansFaqItems } from '../../lib/plan-marketing';
import { PlanCompare } from '../app/plan-compare';
import { PublicPlanCards } from './public-plans';

vi.stubGlobal('React', React);

const plan = (id: string, name: string, price: number, badge = '') => ({
  id, name, description: `${name} words`, badge, bullets: [`${name} bullet`], rank: price > 0 ? 1 : 0, free: price === 0, price_minor: price,
  limits: { requestsPerMonth: 7, leadAlertsPerMonth: 33, whatsappEnabled: price > 0 },
});
const catalogue = (over: Partial<PublicPlans> = {}): PublicPlans => publicPlansSchema.parse({
  buyer: [plan('b0', 'Basic', 0), plan('b1', 'Gold', 410_000, 'Best value')],
  vendor: [plan('v0', 'Shop', 0), plan('v1', 'Shop Max', 620_000)],
  discounts: [1, 2, 3, 4, 5, 6].map((months) => ({ months, pct: months === 6 ? 15 : 0 })),
  extra_request_minor: 25_000, vat_added_pct: null, ...over,
});
const show = (mode: 'buyer' | 'vendor', plans: PublicPlans | null | 'loading') =>
  renderToStaticMarkup(<PublicPlanCards mode={mode} plans={plans} onRetry={() => {}} />);

describe('public plan cards', () => {
  it('show the names, badge, feature lines, prices and terms from the database', () => {
    const html = show('buyer', catalogue());
    for (const words of ['Basic', 'Gold', 'Best value', 'Gold bullet', '₦4,100', 'a month', '6 months', 'Save 15%', 'Requests each month', 'Choose Gold', '₦250']) expect(html).toContain(words);
    const vendor = show('vendor', catalogue());
    for (const words of ['Shop Max', '₦6,200', 'Lead alerts each month', '33']) expect(vendor).toContain(words);
    expect(vendor).not.toContain('extra request');
  });
  it('show a changed price as soon as the database returns it', () => {
    const html = show('buyer', catalogue({ buyer: [plan('b1', 'Gold', 555_500)] }));
    expect(html).toContain('₦5,555');
    expect(html).not.toContain('₦4,100');
  });
  it('say that VAT is added only when checkout adds it', () => {
    expect(show('buyer', catalogue())).not.toContain('VAT');
    expect(show('buyer', catalogue({ vat_added_pct: 7.5 }))).toContain('7.5% VAT is added at checkout');
  });
  it('never fall back to a built-in price', () => {
    expect(show('buyer', null)).toContain('did not load in time');
    expect(show('buyer', null) + show('buyer', 'loading')).not.toContain('₦');
  });
  it('price a longer term the way checkout does', () => {
    const c = catalogue();
    const html = renderToStaticMarkup(<PlanCompare mode="buyer" plans={c.buyer} discounts={c.discounts} months={6} onMonths={() => {}} action={() => null} />);
    expect(html).toContain('₦20,910'); // 6 x 4,100 less 15%
  });
  it('the fixed wording names no plan and no price', () => {
    expect(JSON.stringify([chatExplainer, plansFaqItems])).not.toMatch(/Starter|Vendor Pro|\bFree\b|₦/);
  });
});
