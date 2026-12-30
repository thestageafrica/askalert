import { describe, expect, it } from 'vitest';
import { change, dashboardSchema, daysIn, funnel, keepDashboard, keptDashboard, KEEP_MS, lagosToday, minutesText, presetRange, rangeProblem, series, topParts, type Dashboard } from './dashboard';
import { mayOpenPage } from './roles';

const t = (now: number | null, before: number | null = 0) => ({ now, before, days: {} });
const base: Dashboard = { from: '2026-12-24', to: '2026-12-30', today: '2026-12-30', before_from: '2026-12-17', updated_at: null, history_at: null, attention: {}, totals: { requests: t(20), quoted: t(12), booked: t(3), done: t(0) } };

describe('dashboard', () => {
  it('counts days in Lagos, and fills empty days with 0', () => {
    expect(lagosToday(new Date('2026-12-30T23:30:00Z'))).toBe('2026-12-31');
    const range = presetRange(7, '2027-01-02');
    expect(range).toEqual({ from: '2026-12-27', to: '2027-01-02' });
    expect(daysIn(range)).toHaveLength(7);
    expect(series({ now: 4, before: 0, days: { '2026-12-28': 4 } }, daysIn(range))).toEqual([0, 4, 0, 0, 0, 0, 0]);
  });
  it('refuses a range that cannot be read', () => {
    expect(rangeProblem({ from: '2026-12-02', to: '2026-12-01' }, '2026-12-30')).toMatch(/before/);
    expect(rangeProblem({ from: '2026-12-02', to: '2026-12-31' }, '2026-12-30')).toMatch(/after today/);
    expect(rangeProblem({ from: '2025-01-01', to: '2026-12-30' }, '2026-12-30')).toMatch(/year/);
    expect(rangeProblem({ from: '', to: '2026-12-30' }, '2026-12-30')).toMatch(/both/);
    expect(rangeProblem({ from: '2026-12-01', to: '2026-12-30' }, '2026-12-30')).toBeNull();
  });
  it('says the change in words, and never divides by nothing', () => {
    expect(change(t(12, 10))).toEqual({ text: 'Up 20%', good: true });
    expect(change(t(12, 10), false).good).toBe(false);
    expect(change(t(5, 0)).text).toBe('Up from 0');
    expect(change(t(0, 0)).text).toBe('No change');
    expect(change(t(4, null)).text).toBe('No earlier number yet');
  });
  it('shows how many are lost at each step, also with no requests', () => {
    expect(funnel(base).map((s) => s.lost)).toEqual([null, 40, 75, 100]);
    expect(funnel({ ...base, totals: {} }).map((s) => [s.n, s.lost])).toEqual([[0, null], [0, null], [0, null], [0, null]]);
  });
  it('folds the long tail, and writes times plainly', () => {
    const parts = Array.from({ length: 12 }, (_, i) => ({ slug: `c${i}`, n: 12 - i }));
    expect(topParts(parts)).toHaveLength(8);
    expect(topParts(parts).reduce((n, p) => n + p.n, 0)).toBe(78);
    expect([null, 18, 90, 4320].map(minutesText)).toEqual(['None yet', '18 min', '1.5 hours', '3 days']);
  });
  it('keeps an answer for five minutes', () => {
    keepDashboard('k', base, 1000);
    expect(keptDashboard('k', 1000 + KEEP_MS - 1)).toBe(base);
    expect(keptDashboard('k', 1000 + KEEP_MS)).toBeNull();
  });
  it('reads what finance gets, and lets finance open the dashboard', () => {
    expect(dashboardSchema.safeParse({ ...base, totals: { fees: t(500) } }).success).toBe(true);
    expect([mayOpenPage('finance', '/'), mayOpenPage('finance', '/requests')]).toEqual([true, false]);
  });
});
