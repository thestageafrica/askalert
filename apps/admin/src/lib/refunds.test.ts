import { describe, expect, it } from 'vitest';
import { ageWords, resultWords } from './refunds';

describe('refund words', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  it('says how old the oldest approval is', () => {
    expect(ageWords('2026-12-26T11:35:00Z', now)).toBe('25 min');
    expect(ageWords('2026-12-25T11:00:00Z', now)).toBe('25 h');
    expect(ageWords('2026-12-20T12:00:00Z', now)).toBe('6 days');
  });
  it('never calls an unclear answer a failure or a success', () => {
    expect(resultWords({ ok: false, code: 'no_clear_answer', state: 'sending' })).toContain('stays Sending');
    expect(resultWords({ ok: true, state: 'sending' })).toContain('not paid it out');
    expect(resultWords({ ok: false, code: 'send_failed', reason: 'provider_failed' })).toContain('Approved again');
  });
});
