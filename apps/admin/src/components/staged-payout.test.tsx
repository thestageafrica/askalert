import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { planProblem, type Stage } from '../lib/staged-payout';

vi.stubGlobal('React', React);
const { PayoutStages } = await import('./payments/payout-stages');
const { PlanEditor } = await import('./staged-payout-view');

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const base = { stage: 'service_payment', method: null, handled_by: null, reference: 'R', paid_at: null, released_at: null, part_count: 2 };
const parts = [
  { ...base, id: 'a', status: 'pending', amount_minor: 1_000_000, part_no: 1, part_name: 'Start', part_pct: 40, part_trigger: 'start', part_state: 'due', due_at: '2026-12-29T10:00:00Z', figures: { payout_fee_minor: 5_000, net_minor: 995_000 } },
  { ...base, id: 'b', status: 'pending', amount_minor: 1_500_000, part_no: 2, part_name: 'End', part_pct: 60, part_trigger: 'done', part_state: 'waiting', due_at: null, figures: null },
];

describe('stages on the payment page', () => {
  it('finance and super admin can act; other staff only read', () => {
    const show = (role: 'finance' | 'super_admin' | 'operations' | 'read_only') => html(<PayoutStages parts={parts} paymentId="p" role={role} onDone={async () => undefined} />);
    for (const role of ['finance', 'super_admin'] as const) {
      expect(show(role)).toContain('Release this part');
      expect(show(role)).toContain('Make it due now');
    }
    for (const role of ['operations', 'read_only'] as const) expect(show(role)).not.toMatch(/Release this part|Make it due now|Reason or note/);
    for (const text of ['Part 1 of 2: Start (40%)', 'When the job is done', '9,950', 'Due', 'Waiting']) expect(show('read_only')).toContain(text);
  });
  it('a part that waits for a second person has no button', () => {
    const out = html(<PayoutStages parts={[{ ...parts[0]!, waiting_second_person: true }]} paymentId="p" role="finance" onDone={async () => undefined} />);
    expect(out).toContain('second person');
    expect(out).not.toContain('Release this part');
  });
});

describe('plans', () => {
  const s = (pct: number, trigger: Stage['trigger'], name = 'Part'): Stage => ({ name, pct, trigger });
  it('explains what is wrong', () => {
    expect(planProblem('Plan', [s(40, 'start'), s(60, 'done')])).toBeNull();
    expect(planProblem('Plan', [s(40, 'start'), s(50, 'done')])).toContain('90 percent');
    expect(planProblem('Plan', [s(40, 'done'), s(60, 'start')])).toContain('last part');
    expect(planProblem('Plan', [s(100, 'done')])).toContain('2 to 5');
    expect(planProblem('', [s(40, 'start'), s(60, 'done')])).toContain('name');
  });
  it('cannot be saved without a reason', () => {
    const show = (reason: string) => html(<PlanEditor plan={null} reason={reason} busy={false} onSave={() => undefined} />);
    expect(show('')).toContain('Add plan');
    expect(show('')).toMatch(/disabled=""[^>]*>[^<]*Add plan|<button[^>]*disabled=""[^>]*>.*Add plan/);
  });
});
