import { describe, expect, it } from 'vitest';
import { earningStatus, earningTotals, type Earning } from './earnings-remote';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const row = (patch: Partial<Earning>): Earning => ({
  id: 'p1',
  amount_minor: 100_000,
  status: 'pending',
  stage: 'service_payment',
  frozen: false,
  review_status: null,
  eligible_at: null,
  paid_at: null,
  created_at: '2026-12-01T00:00:00Z',
  request_id: 'r1',
  service_name: 'AC repair',
  job_title: 'AC not cooling',
  job_ref: 'LD-1',
  ...patch,
});

describe('vendor earnings', () => {
  it('adds up paid, this month and waiting, and ignores cancelled', () => {
    const totals = earningTotals(
      [
        row({ status: 'paid', paid_at: '2026-12-02T10:00:00Z' }),
        row({ status: 'paid', paid_at: '2026-11-02T10:00:00Z' }),
        row({ status: 'pending' }),
        row({ status: 'failed' }),
        row({ status: 'cancelled' }),
      ],
      NOW,
    );
    expect(totals).toEqual({ paidMinor: 200_000, monthMinor: 100_000, waitingMinor: 200_000 });
  });

  it('says why money is not in the bank yet, without banned words', () => {
    expect(earningStatus(row({ frozen: true }), NOW)).toBe('Paused while an issue is checked');
    expect(earningStatus(row({ review_status: 'pending' }), NOW)).toBe('Being checked by AskAlert');
    expect(earningStatus(row({}), NOW)).toBe('Waiting for the job to finish');
    expect(earningStatus(row({ eligible_at: '2026-12-13T00:00:00Z' }), NOW)).toBe('Ready to be paid');
  });

  it('says AskAlert pays an approved payout by bank transfer, then when it was paid', () => {
    expect(earningStatus(row({ status: 'processing', business_days: 1 }), NOW)).toBe(
      'Approved. AskAlert pays you by bank transfer within 1 business day.',
    );
    expect(earningStatus(row({ status: 'processing', sent: true }), NOW)).toBe('On its way to your bank');
    expect(earningStatus(row({ status: 'paid', paid_at: '2026-12-13T10:00:00Z', bank_reference: 'TRF-9' }), NOW)).toMatch(/^Paid by bank transfer on .*2026, reference TRF-9$/);
  });
});
