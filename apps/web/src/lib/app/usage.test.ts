import { describe, expect, it } from 'vitest';
import { lagosDay, meters, meterState, rangeLine, rowTitle, toCsv, type UsageRow, type UsageSummary } from './usage';

const row: UsageRow = { id: 'c:1', occurred_at: '2026-12-12T14:20:00Z', kind: 'credits_spent', feature_key: 'relay_message', quantity: null, credits: -500, value_minor: null, balance_after: 99_500, source: 'credits' };
const plan: UsageSummary['plan'] = { planName: 'Free', endsAt: '2027-01-01T00:00:00Z', walletBalanceMinor: 0, bonusLeadAlerts: 10, limits: { requestsPerMonth: 6, leadAlertsPerMonth: 20, chatMessages: 10_000 }, usage: { requests: 5, leadAlerts: 30 } };

describe('usage wording and figures', () => {
  it('shows the exact range on the Lagos clock', () => {
    expect(rangeLine('2026-11-12T14:20:00Z', '2026-12-12T14:20:00Z')).toBe('12 Nov, 15:20 to 12 Dec, 15:20, Lagos time');
    expect(lagosDay('2026-12-12', false)).toBe('2026-12-12T00:00:00+01:00');
  });
  it('names a row and keeps a negative amount as a number in the file', () => {
    expect(rowTitle(row)).toBe('Credits spent: relayed message');
    const csv = toCsv([row]);
    expect(csv).toContain('-₦5');
    expect(csv).not.toContain("'-");
    expect(csv.split('\r\n')).toHaveLength(2);
  });
  it('names Plug Track rewards, with their value', () => {
    const reward = (kind: string, feature_key: string, value_minor: number) => rowTitle({ ...row, kind, feature_key, value_minor, credits: 0, source: 'earned' });
    expect(reward('reward_granted', 'credit', 30_000)).toBe('Reward credit on its way (₦300.00)');
    expect(reward('reward_vested', 'starter_discount', 100_000)).toBe('Plan discount ready (₦1,000.00)');
    expect(reward('reward_debt', 'fee_waiver', 15_000)).toBe('Reward credit already used when taken back, nothing to pay (₦150.00)');
  });
  it('warns near the limit, counts earned alerts and calls a huge limit unlimited', () => {
    const [requests] = meters('buyer', plan);
    expect(requests && meterState(requests)).toBe('near');
    const [alerts, chat] = meters('vendor', plan);
    expect(alerts && [alerts.limit, meterState(alerts)]).toEqual([30, 'full']);
    expect(chat?.limit).toBeNull();
  });
});
