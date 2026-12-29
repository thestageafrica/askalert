import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { StagedPayout } from '../lib/staged-payout';

vi.stubGlobal('React', React);
const { PayoutStages } = await import('./payments/payout-stages');
const { StagedPayoutBody } = await import('./staged-payout-view');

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

describe('the Paying in parts page', () => {
  const page: StagedPayout = { on: false, wording_on: false, fee_pct: 1, max_pct: 100, bookings: [{ payment_id: 'p1', request_ref: 'ASK-1', paid_at: null, start_pct: 40, job_minor: 10_000_000, fee_minor: 60_000, fee_vat_minor: 4_500,
    parts: [{ no: 1, pct: 40, trigger: 'start', amount_minor: 3_600_000, state: 'paid' }, { no: 2, pct: 60, trigger: 'done', amount_minor: 5_400_000, state: 'waiting' }] }] };
  it('shows the switch, the two settings and each booking with its share, amounts and states', () => {
    const out = html(<StagedPayoutBody data={page} />);
    for (const text of ['Off: every new booking', '1% of the part released after the job', '100%', 'ASK-1', '40% at the start', '36,000', '54,000', '645', 'Paid', 'Waiting']) expect(out).toContain(text);
    expect(out).not.toMatch(/<select|Add plan|Categories/);
  });
  it('says when nothing uses it', () => {
    expect(html(<StagedPayoutBody data={{ ...page, on: true, bookings: [] }} />)).toContain('No booking has used it yet');
  });
});
