import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanHub, PlanQuote } from '../../lib/app/plan-hub';
import { PlanHubBody, QuoteBreakdown } from './plan-hub';

const day = (n: number) => new Date(Date.parse('2026-12-10T12:00:00Z') + n * 86_400_000).toISOString();
const plan = (id: string, name: string, rank: number, price: number, badge = ''): PlanHub['plans'][number] => ({
  id, name, description: '', badge, bullets: [`${name} bullet`], rank, free: rank === 0, price_minor: price, limits: { requestsPerMonth: 6, whatsappEnabled: rank > 0 },
});
const hub = (over: Partial<PlanHub> = {}): PlanHub => ({
  mode: 'buyer',
  current: { plan_id: 'plan_buyer_starter', name: 'Starter', rank: 1, free: false, purchased_at: day(-9), starts_at: day(-9), ends_at: day(21), term_months: 1, in_grace: false, paid_until: day(21) },
  waiting: [], ended: null, next_reset_at: '2027-01-01T00:00:00Z', renew_window_days: 7,
  usage: { requests: 2, relayedMessages: 0 }, limits: { requestsPerMonth: 6, relayedMessages: 150 }, bonus_lead_alerts: 0, balance_minor: 60_000,
  plans: [plan('plan_buyer_free', 'Free', 0, 0), plan('plan_buyer_starter', 'Starter', 1, 300_000, 'Most popular')],
  discounts: [{ months: 1, pct: 0 }, { months: 3, pct: 10 }],
  history: [{ id: 'p1', date: day(-9), item: 'Starter plan, 1 month', status: 'paid', receipt_number: 'R1', amount_minor: 306_000 }],
  ...over,
});
const show = (h: PlanHub) => renderToStaticMarkup(<PlanHubBody hub={h} extraPriceMinor={20_000} extraChatPriceMinor={5} usageHref="/app/usage/" onChanged={async () => {}} />);
const button = (html: string, words: string) => new RegExp(`<button[^>]*>(?:<[^>]*>)*${words}<`).test(html);

describe('Plans and credits screen', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T12:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  it('shows the countdown, the credit cover, the badges and the receipt, and no Renew three weeks out', () => {
    const html = show(hub());
    for (const words of ['21 days left', 'Covers 3 extra requests', 'Most popular', 'Current', 'Save 10%', '/checkout/?id=p1', 'does not renew automatically']) expect(html).toContain(words);
    expect(button(html, 'Renew')).toBe(false);
    expect(button(html, 'Upgrade')).toBe(false);
  });
  it('offers Renew inside the window and Upgrade when a higher plan exists', () => {
    const h = hub();
    const html = show(hub({ current: { ...h.current, ends_at: day(5) }, plans: [...h.plans, plan('plan_buyer_plus', 'Plus', 2, 900_000)] }));
    expect(button(html, 'Renew')).toBe(true);
    expect(button(html, 'Upgrade')).toBe(true);
    expect(html).toContain('Upgrade to Plus');
  });
  it('says when an ended plan ended, and offers Renew', () => {
    const h = hub();
    const html = show(hub({ current: { ...h.current, plan_id: 'plan_buyer_free', name: 'Free', rank: 0, free: true }, ended: { plan_id: 'plan_buyer_starter', name: 'Starter', ended_at: '2026-12-08T10:00:00Z' } }));
    expect(html).toContain('Your plan ended on 8 Dec 2026');
    expect(button(html, 'Renew')).toBe(true);
  });
  it('says credit covers extra chat messages, and warns only when it does not', () => {
    const used = { requests: 2, relayedMessages: 150 };
    expect(show(hub({ usage: used }))).toContain('each extra chat message uses credit');
    expect(show(hub({ usage: used, balance_minor: 0 }))).toContain('You have used your chat messages. Top up or upgrade');
  });
  it('names the plan a vendor falls back to', () => {
    const h = hub();
    const html = show(hub({ mode: 'vendor', current: { ...h.current, plan_id: 'plan_vendor_free', name: 'Vendor Free', rank: 0, free: true }, ended: { plan_id: 'plan_vendor_pro', name: 'Vendor Pro', ended_at: '2026-12-08T10:00:00Z' } }));
    expect(html).toContain('You are now on the Vendor Free plan');
  });
  it('shows a plan with no end date as active, without a countdown', () => {
    const h = hub();
    const html = show(hub({ current: { ...h.current, ends_at: null } }));
    expect(html).toContain('Active');
    expect(html).toContain('No end date set');
    expect(html).not.toContain('days left');
  });
});

describe('what an upgrade costs', () => {
  const quote: PlanQuote = {
    kind: 'upgrade', months: 1, list_minor: 400_000, discount_minor: 0, credit_minor: 400_000, reward_discount_minor: 0, extra_days: 46, vat_minor: 0, vat_inclusive: false,
    total_minor: 0, payable_minor: 0, starts_at: '2026-12-10T12:00:00Z', ends_at: '2027-02-25T12:00:00Z',
    refund_rules: ['You can ask for a refund within 48 hours of paying, if you have not used the plan.', 'The payment processing fee is not returned.'],
  };
  it('shows the extra days and the later end date when the old plan was worth more', () => {
    const html = renderToStaticMarkup(<QuoteBreakdown quote={quote} />);
    expect(html).toMatch(/Extra days from your old plan<\/dt><dd[^>]*>46</);
    expect(html).toContain('25 Feb 2027');
    expect(html).toContain('Nothing to pay');
  });
  it('shows the refund rules before paying, and none when there is nothing to pay', () => {
    expect(renderToStaticMarkup(<QuoteBreakdown quote={{ ...quote, payable_minor: 5000 }} />)).toMatch(/Refunds.*within 48 hours.*processing fee is not returned/);
    expect(renderToStaticMarkup(<QuoteBreakdown quote={quote} />)).not.toContain('Refunds');
  });
  it('says nothing about extra days when there are none', () => {
    expect(renderToStaticMarkup(<QuoteBreakdown quote={{ ...quote, extra_days: 0, payable_minor: 5000 }} />)).not.toContain('Extra days');
  });
});
