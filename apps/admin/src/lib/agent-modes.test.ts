import { describe, expect, it } from 'vitest';
import { agentModesSchema, canTurnOn, changedText, modeErrorText } from './agent-modes';

describe('agent mode switches', () => {
  it('turning on needs the exact word and a reason', () => {
    expect(canTurnOn('TURN ON', 'pilot test')).toBe(true);
    expect(canTurnOn('turn on', 'pilot test')).toBe(false);
    expect(canTurnOn('TURN ON', 'ok')).toBe(false);
    expect(canTurnOn('TURN ON', 'x'.repeat(201))).toBe(false);
  });

  it('says who changed it last, or that nobody has', () => {
    expect(changedText({ changed_by: null, changed_at: null })).toBe('Never changed.');
    expect(changedText({ changed_by: 'Ada', changed_at: '2026-12-24T09:00:00Z' })).toBe('Last changed by Ada on 24 Dec 2026, 10:00.');
  });

  it('reads the database answer and refuses another switch', () => {
    const row = { key: 'ASSIST_ENABLED', enabled: false, changed_by: null, changed_at: null, reason: null };
    expect(agentModesSchema.safeParse([row]).success).toBe(true);
    expect(agentModesSchema.safeParse([{ ...row, key: 'ESCROW_ENABLED' }]).success).toBe(false);
  });

  it('turns refusals into plain words', () => {
    expect(modeErrorText('reason_has_contact')).toMatch(/phone numbers/);
    expect(modeErrorText('permission_denied')).toMatch(/super admin/);
    expect(modeErrorText('reason_length')).toMatch(/5 to 200/);
  });
});
