import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PayoutPart, PayoutParts } from '../../lib/app/payout-parts';

vi.stubGlobal('React', React);
vi.setConfig({ testTimeout: 30_000 });
const { PayoutPartsView, PayoutPreviewView, PlanAgreement } = await import('./payout-parts');
const { PaymentPullUp } = await import('../app/payment-pull-up');
const { partStateText, triggerText } = await import('../../lib/app/payout-parts');

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const none = () => undefined;
const part = (p: Partial<PayoutPart>): PayoutPart => ({ id: 'p', no: 1, of: 2, name: 'When work starts', pct: 40, trigger: 'start', state: 'waiting', due_at: null, can_agree: false, can_mark_ready: false, ...p });
const parts = (role: 'buyer' | 'vendor', list: PayoutPart[]): PayoutParts => ({ role, answer_days: 3, after_days: 7, parts: list });
const plan = { key: 'k', answer_days: 3, after_days: 7, stages: [{ name: 'Start', pct: 30, trigger: 'start' as const }, { name: 'Halfway', pct: 30, trigger: 'buyer_ok' as const }, { name: 'End', pct: 40, trigger: 'after_done' as const }] };

describe('how the vendor gets paid', () => {
  it('shows the buyer the shares, the moments and the days to answer, with a box to tick', () => {
    const out = html(<PlanAgreement plan={plan} agreed={false} onAgree={none} />);
    for (const text of ['Start: 30%', 'When the vendor starts the job', '7 days after you confirm the job is done', '3 days', 'type="checkbox"', 'min-h-11']) expect(out).toContain(text);
    expect(out).not.toMatch(/₦|commission|escrow|\bheld?\b|in stages/i);
  });
  it('the total is broken down, and the button waits for the tick', () => {
    const out = html(<PaymentPullUp open onOpenChange={none} heading="Bola" amountMinor={4_600_000} check={{ price_minor: 4_500_000, vat_minor: 0, processing_fee_minor: 100_000 }} disabled sandbox={null} onConfirm={none} />);
    for (const text of ['Price', '45,000', 'Payment processing fee', '1,000', '46,000', 'disabled']) expect(out).toContain(text);
    expect(out).not.toContain('VAT');
  });
  it('a buyer can agree to a part that is ready and never sees the vendor amount; a vendor sees the amount after the fee', () => {
    const buyer = html(<PayoutPartsView data={parts('buyer', [part({ state: 'waiting_answer', can_agree: true, due_at: '2026-12-30T10:00:00Z' })])} busy={false} onAct={none} />);
    expect(buyer).toContain('Yes, this part is done');
    expect(buyer).toContain('30 Dec');
    expect(buyer).not.toContain('₦');
    const vendor = html(<PayoutPartsView data={parts('vendor', [part({ state: 'paid', gross_minor: 1_000_000, payout_fee_minor: 5_000, net_minor: 995_000 }), part({ id: 'q', no: 2, can_mark_ready: true })])} busy={false} onAct={none} />);
    for (const text of ['1 of 2 parts paid', '9,950', 'Tell the buyer it is ready']) expect(vendor).toContain(text);
  });
  it('before a price is sent the vendor sees every part, the fees, and the cost of one payment', () => {
    const out = html(<PayoutPreviewView onChoose={none} preview={{ plan: { id: '1', name: 'A', parts: [{ name: 'Start', pct: 40, trigger: 'start', gross_minor: 1_000_000, fee_minor: 5_000, net_minor: 995_000 }, { name: 'End', pct: 60, trigger: 'done', gross_minor: 1_500_000, fee_minor: 5_000, net_minor: 1_495_000 }] }, one_payment_fee_minor: 5_000, choices: [{ id: '1', name: 'A' }, { id: '2', name: 'B' }] }} />);
    for (const text of ['Transfer fees in all: ₦100', 'One payment at the end would cost ₦50', '14,950', 'Plan for your next quotes']) expect(out).toContain(text);
    expect(html(<PayoutPreviewView onChoose={none} preview={{ plan: null }} />)).toBe('');
  });
  it('says each state in plain words', () => {
    expect(partStateText(part({ state: 'paused' }), 'buyer', 7)).toContain('AskAlert looks into a problem');
    expect(partStateText(part({}), 'vendor', 7)).toBe('After you start the job');
    expect(triggerText('after_done', 'vendor', 1)).toBe('1 day after the job is done');
  });
});
