import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { TWO_PART_COPY } from '@askalert/core';
import type { PayoutPart, PayoutParts } from '../../lib/app/payout-parts';

vi.stubGlobal('React', React);
vi.setConfig({ testTimeout: 30_000 });
const { PayoutPartsView, SplitChooser } = await import('./payout-parts');
const { PaymentPullUp } = await import('../app/payment-pull-up');
const { partStateText, readPct, splitAmounts, triggerText } = await import('../../lib/app/payout-parts');

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const none = () => undefined;
const part = (p: Partial<PayoutPart>): PayoutPart => ({ id: 'p', no: 1, of: 2, name: 'When work starts', pct: 40, trigger: 'start', state: 'waiting', due_at: null, can_agree: false, can_mark_ready: false, ...p });
const parts = (role: 'buyer' | 'vendor', list: PayoutPart[]): PayoutParts => ({ role, answer_days: 3, after_days: 7, parts: list });
describe('how the vendor gets paid', () => {
  it('is a switch that is off; on, it has a slider, two buttons, a number box and both amounts', () => {
    const show = (on: boolean, pct: number) => html(<SplitChooser priceMinor={10_000_000} maxPct={100} on={on} pct={pct} onChange={none} />);
    expect(show(false, 0)).toContain('Pay in two parts');
    expect(show(false, 0)).not.toContain('type="range"');
    const out = show(true, 40);
    for (const text of ['Agree the split with the vendor in the chat first', 'type="range"', 'step="1"', 'aria-valuetext="40%"', 'One percent less', 'One percent more', 'Released when the job starts (40%)', '40,000', 'Released when the job is done (60%)', '60,000']) expect(out).toContain(text);
    expect(show(true, 0)).toContain('No extra fee');
    expect(show(true, 100)).toContain('released when the job starts');
    expect(out).not.toMatch(/commission|budget|escrow|\bheld?\b|in stages/i);
  });
  it('rounds part 1 down to a kobo, loses nothing, and keeps a typed number inside the limits', () => {
    expect(splitAmounts(10_000_033, 33)).toEqual({ startMinor: 3_300_010, laterMinor: 6_700_023 });
    expect([readPct('', 100), readPct('45', 100), readPct('999', 100), readPct('80', 50), readPct(-1, 100)]).toEqual([0, 45, 100, 50, 0]);
  });
  it('the total is broken down with the fee and its VAT, and the button waits for the figures', () => {
    const check = { price_minor: 10_000_000, vat_minor: 0, processing_fee_minor: 220_050, split: { max_pct: 100, start_pct: 30, fee_minor: 70_000, fee_vat_minor: 5_250 } };
    const out = html(<PaymentPullUp open onOpenChange={none} heading="Bola" amountMinor={10_295_300} check={check} disabled sandbox={null} onConfirm={none} />);
    for (const text of ['Two-part payment fee', '752.50', '52.50', 'Payment processing fee', '102,953', 'disabled']) expect(out).toContain(text);
    const plain = html(<PaymentPullUp open onOpenChange={none} heading="Bola" amountMinor={10_220_000} check={{ ...check, split: null }} sandbox={null} onConfirm={none} />);
    expect(plain).not.toContain('Two-part');
  });
  it('the line in the chat has the same words in the app and in the database', () => {
    const sql = readFileSync(new URL('../../../../../supabase/migrations/20261211000498_two_part_payment.sql', import.meta.url), 'utf8');
    expect(TWO_PART_COPY.chat(30)).toBe('Buyer chose to release 30% when the job starts and 70% when the job is done');
    expect(sql).toContain(TWO_PART_COPY.chat(100));
    expect(sql).toContain('Buyer chose to release %s%% when the job starts and %s%% when the job is done');
  });
  it('a buyer can agree to a part that is ready and never sees the vendor amount; a vendor sees the amount after the fee', () => {
    const buyer = html(<PayoutPartsView data={parts('buyer', [part({ state: 'waiting_answer', can_agree: true, due_at: '2026-12-30T10:00:00Z' })])} busy={false} onAct={none} />);
    expect(buyer).toContain('Yes, this part is done');
    expect(buyer).toContain('30 Dec');
    expect(buyer).not.toContain('₦');
    const vendor = html(<PayoutPartsView data={parts('vendor', [part({ state: 'paid', gross_minor: 1_000_000, payout_fee_minor: 5_000, net_minor: 995_000 }), part({ id: 'q', no: 2, can_mark_ready: true })])} busy={false} onAct={none} />);
    for (const text of ['1 of 2 parts paid', '9,950', 'Tell the buyer it is ready']) expect(vendor).toContain(text);
  });
  it('says each state in plain words', () => {
    expect(partStateText(part({ state: 'paused' }), 'buyer', 7)).toContain('AskAlert looks into a problem');
    expect(partStateText(part({}), 'vendor', 7)).toBe('After you start the job');
    expect(triggerText('after_done', 'vendor', 1)).toBe('1 day after the job is done');
  });
});
