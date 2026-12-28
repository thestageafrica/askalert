import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PlanRefundFacts } from '../components/plan-refund-panel';
import { can } from './permissions';
import { isPlanPurpose, planRefundSchema, refundProblem } from './plan-refund';

vi.mock('./admin-store', () => ({ useAdminStore: () => ({ role: 'finance' }) }));
vi.stubGlobal('React', React);

const base = {
  payment_id: 'p', plan: 'Vendor Pro', mode: 'vendor', paid_minor: 537500, vat_minor: 37500, processing_fee_minor: 10000, provider_cost_minor: 8000,
  cost_kept_minor: 0, price_refund_minor: 537500, fee_refund_minor: 0, refund_minor: 537500, askalert_cost_minor: 0, paid_at: '2026-12-20T09:00:00Z',
  window_ends_at: '2026-12-22T09:00:00Z', waiting: false, blocked: null, reasons: [], eligible: true, second_approval: false, requests: [],
};
const html = (change: object) => renderToStaticMarkup(createElement(PlanRefundFacts, { data: planRefundSchema.parse({ ...base, ...change }) }));

describe('plan refund', () => {
  it('shows the plan price, the processing fee and what goes back before anyone confirms', () => {
    const page = html({});
    for (const text of ['Within the refund policy', 'Vendor Pro', '₦5,375', '₦375', '₦100', 'Processing fee returned', 'The person gets back']) expect(page).toContain(text);
    expect(page).not.toContain('AskAlert loses');
  });
  it('says why it is outside the policy, or cannot be done, and what a returned fee costs', () => {
    expect(html({ eligible: false, reasons: ['window_over', 'used'] })).toMatch(/Outside the refund policy.*window is over.*already used/s);
    expect(html({ eligible: false, blocked: 'later_plan_first' })).toMatch(/Cannot be refunded.*later one first/s);
    expect(html({ fee_refund_minor: 10000, refund_minor: 547500, askalert_cost_minor: 8000 })).toContain('AskAlert loses ₦80');
  });
  it('is for a super admin and finance, on plan payments only', () => {
    expect((['super_admin', 'finance', 'operations', 'support', 'read_only'] as const).map((r) => can(r, 'admin_refund_plan'))).toEqual([true, true, false, false, false]);
    expect(['plan', 'vendor_pro', 'credit_topup', 'service_payment'].map(isPlanPurpose)).toEqual([true, true, false, false]);
    expect(refundProblem('refund_blocked: plan_over')).toBe('This plan is already over.');
    expect(refundProblem('own_request')).toMatch(/someone else/);
  });
});
