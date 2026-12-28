import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PlanCatalogEditor } from '../components/plan-catalog-editor';
import { can } from './permissions';
import { catalogSchema, emptyPlanForm, planDetails, planFigures, planForm, planProblem } from './plan-catalog';
import { historyName, historyValue } from './pricing';
import { mayOpenPage } from './roles';

const who = vi.hoisted(() => ({ role: 'super_admin' }));
vi.mock('./admin-store', () => ({ useAdminStore: () => who }));

vi.stubGlobal('React', React);

const catalog = catalogSchema.parse({
  plans: [
    { id: 'plan_buyer_free', mode: 'buyer', name: 'Buyer Free', description: '', badge: '', sort_order: 0, ladder_rank: 0, bullets: [], active: true, version: 1, price_minor: 0, limits: { requestsPerMonth: 2 } },
    { id: 'plan_buyer_starter', mode: 'buyer', name: 'Buyer Starter', description: 'For regular asking.', badge: 'Most popular', sort_order: 10, ladder_rank: 1, bullets: ['One', 'Two'], active: true, version: 4, price_minor: 300000, limits: { requestsPerMonth: 6, whatsappEnabled: true, kept: 'elsewhere' } },
  ],
  discounts: [{ months: 1, pct: 0 }, { months: 3, pct: 10 }],
  settings: [{ key: 'renew_window_days', value: 7, min: 1, max: 60 }],
});
const starter = catalog.plans[1]!;

describe('plan catalogue editor', () => {
  it('sends what the form shows, in kobo, and only the allowances it edits', () => {
    const form = planForm(starter);
    expect(planDetails(form)).toEqual({ mode: 'buyer', name: 'Buyer Starter', description: 'For regular asking.', badge: 'Most popular', sort_order: 10, ladder_rank: 1, bullets: ['One', 'Two'], active: true });
    expect(planFigures(form)).toEqual({ price_minor: 300000, limits: { requestsPerMonth: 6, whatsappEnabled: true, voiceNotes: false, bookingFeeWaived: false } });
  });
  it('refuses a missing name, half a naira and too many lines', () => {
    expect(planDetails(emptyPlanForm('vendor'))).toBeNull();
    expect(planFigures({ ...planForm(starter), price: '2.5' })).toBeNull();
    expect(planFigures({ ...planForm(starter), limits: { requestsPerMonth: '-1' } })).toBeNull();
    expect(planDetails({ ...planForm(starter), bullets: Array(13).fill('x').join('\n') })).toBeNull();
  });
  it('lets a super admin edit and other roles only look', () => {
    const draw = (editable: boolean) => renderToStaticMarkup(createElement(PlanCatalogEditor, { catalog, editable, ready: editable, change: () => undefined }));
    expect(draw(true)).toContain('Save price and allowances');
    expect(draw(true)).toContain('Add a plan');
    who.role = 'finance';
    const seen = draw(false);
    expect(seen).toContain('Buyer Starter');
    expect(seen).toContain('3 months');
    expect(seen).not.toContain('Save price and allowances');
    expect(seen).not.toContain('Add a plan');
  });
  it('keeps every change with a super admin; finance can open the page', () => {
    expect(mayOpenPage('finance', '/pricing')).toBe(true);
    for (const fn of ['admin_save_plan', 'admin_save_term_discount', 'admin_save_plan_setting', 'admin_publish_plan', 'admin_extend_plan', 'admin_end_plan', 'admin_adjust_credit'] as const) {
      expect(can('super_admin', fn)).toBe(true);
      for (const role of ['finance', 'operations', 'support', 'read_only'] as const) expect(can(role, fn)).toBe(false);
    }
  });
  it('names each change in the history and each refusal in plain words', () => {
    expect([historyName('term_discount:3'), historyValue('term_discount:3', '10')]).toEqual(['Discount for 3 months', '10%']);
    expect(historyName('plan_setting:grace_days')).toBe('Grace days after the end');
    expect(historyValue('plan_details:plan_buyer_starter', 'Buyer Starter, rank 1')).toBe('Buyer Starter, rank 1');
    expect(historyValue('plan_new:plan_buyer_plus', '500000')).toContain('5,000');
    expect(planProblem('version_conflict: the plan changed')).toContain('Reload');
  });
});
