import { describe, expect, it } from 'vitest';
import type { Earning } from './earnings-remote';
import { earningTabCounts, earningTone, earningTrack, earningsCsv, filterEarnings, groupEarningsByMonth, monthlyBars } from './earnings-view';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const row = (patch: Partial<Earning>): Earning => ({
  id: 'p',
  amount_minor: 100_050,
  status: 'pending',
  stage: 'service_payment',
  frozen: false,
  review_status: null,
  eligible_at: null,
  paid_at: null,
  created_at: '2026-12-01T10:00:00Z',
  request_id: 'r1',
  service_name: 'AC repair',
  job_title: 'AC not cooling',
  job_ref: 'LD-1',
  ...patch,
});

describe('earnings screen logic', () => {
  it('reads the tone and how far the money has come', () => {
    expect(earningTone(row({ status: 'paid' }), NOW)).toBe('paid');
    expect(earningTone(row({ frozen: true }), NOW)).toBe('paused');
    expect(earningTone(row({ status: 'failed' }), NOW)).toBe('problem');
    expect(earningTone(row({ eligible_at: '2026-12-14T00:00:00Z' }), NOW)).toBe('ready');
    expect([row({}), row({ eligible_at: '2026-12-14T00:00:00Z' }), row({ status: 'processing' }), row({ status: 'paid' })].map((r) => earningTrack(r, NOW))).toEqual([0, 1, 2, 3]);
  });

  it('counts tabs without cancelled rows and filters by search', () => {
    const rows = [row({ id: 'a' }), row({ id: 'b', status: 'paid', paid_at: '2026-12-10T00:00:00Z', job_title: 'Gate repair' }), row({ id: 'c', frozen: true }), row({ id: 'd', status: 'cancelled' })];
    expect(earningTabCounts(rows, NOW)).toEqual({ all: 3, waiting: 1, paid: 1, attention: 1 });
    expect(filterEarnings(rows, 'paid', '', NOW).map((r) => r.id)).toEqual(['b']);
    expect(filterEarnings(rows, 'all', 'gate', NOW).map((r) => r.id)).toEqual(['b']);
  });

  it('groups by month with a subtotal, newest first', () => {
    const groups = groupEarningsByMonth([row({ id: 'a' }), row({ id: 'b', created_at: '2026-11-20T10:00:00Z', amount_minor: 5000 })]);
    expect(groups.map((g) => [g.label, g.totalMinor])).toEqual([['December 2026', 100_050], ['November 2026', 5000]]);
  });

  it('draws six months ending this one', () => {
    const bars = monthlyBars([row({ status: 'paid', paid_at: '2026-10-05T10:00:00Z' }), row({})], NOW);
    expect(bars.map((b) => b.label)).toEqual(['Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']);
    expect(bars[3]).toMatchObject({ paidMinor: 100_050, waitingMinor: 0 });
    expect(bars[5]).toMatchObject({ paidMinor: 0, waitingMinor: 100_050 });
  });

  it('writes a safe CSV in naira with two decimals', () => {
    const csv = earningsCsv([row({ job_title: '=HYPERLINK("x")' })], NOW);
    const [head, line] = csv.split('\r\n');
    expect(head).toContain('"Amount (NGN)"');
    expect(line).toContain('"1000.50"');
    expect(line).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
