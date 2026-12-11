import { describe, expect, it } from 'vitest';
import { POLICY_GROUPS, buildPolicyPatch } from './booking-policy';

const current = { reschedule_limit: 2, late_cancel_refund_pct: 100, require_arrival_before_visit_done: false, payout_release_mode: 'manual' };

describe('booking policy edits', () => {
  it('sends only what changed', () => {
    const r = buildPolicyPatch(current, { reschedule_limit: '3', late_cancel_refund_pct: '100', require_arrival_before_visit_done: true, payout_release_mode: 'manual' });
    expect(r).toEqual({ ok: true, patch: { reschedule_limit: 3, require_arrival_before_visit_done: true } });
  });
  it('refuses a number outside its limits, a blank, or a fraction where a whole number is needed', () => {
    expect(buildPolicyPatch(current, { late_cancel_refund_pct: '150' }).ok).toBe(false);
    expect(buildPolicyPatch(current, { reschedule_limit: '' }).ok).toBe(false);
    expect(buildPolicyPatch(current, { reschedule_limit: '1.5' }).ok).toBe(false);
  });
  it('lists every rule once', () => {
    const keys = POLICY_GROUPS.flatMap((g) => g.fields.map((f) => f.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('checkin_grace_minutes');
  });
});
