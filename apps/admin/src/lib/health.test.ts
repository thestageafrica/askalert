import { describe, expect, it } from 'vitest';
import { THRESHOLD_FIELDS, detailText, plainName, thresholdProblem } from './health';

const good = Object.fromEntries(THRESHOLD_FIELDS.map((f) => [f.key, String(f.min)]));

describe('health page helpers', () => {
  it('refuses a value outside its limits, a fraction and a missing reason', () => {
    expect(thresholdProblem(good, 'quieter alerts')).toBeNull();
    expect(thresholdProblem({ ...good, red_alert_minutes: '4' }, 'quieter alerts')).toContain('from 5 to 1440');
    expect(thresholdProblem({ ...good, payout_unpaid_days: '2.5' }, 'quieter alerts')).not.toBeNull();
    expect(thresholdProblem(good, ' ')).toContain('why');
  });

  it('says job and schedule details in words', () => {
    expect(plainName('askalert-release-payouts')).toBe('Release payouts');
    expect(detailText({ name: 'x', waiting: 3, stuck: 1 })).toBe('3 waiting, 1 stuck');
    expect(detailText({ name: 'x', bad: false, last_good_at: null })).toBe('Not run yet');
    expect(detailText({ name: 'x', bad: false, off: true, last_good_at: null })).toBe('Off on purpose');
  });
});
