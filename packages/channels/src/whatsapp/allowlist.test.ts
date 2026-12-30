import { describe, expect, it } from 'vitest';
import { decideBuyerQuoteDelivery } from './buyer-quote-delivery';
import { allowlistPhones, isAllowlisted, parseAllowlist } from './send-gate';

describe('allowlist rule', () => {
  it('compares digits, so every way of writing one number is the same number', () => {
    for (const entry of ['2348012345678', '+2348012345678', '+234 801 234 5678', '234-801-234-5678']) {
      expect(isAllowlisted([entry], '+2348012345678')).toBe(true);
      expect(isAllowlisted(new Set([entry]), '2348012345678')).toBe(true);
    }
  });

  it('does not let another number, or an empty one, through', () => {
    expect(isAllowlisted(['2348012345679'], '+2348012345678')).toBe(false);
    expect(isAllowlisted(['+234801234567'], '+2348012345678')).toBe(false);
    expect(isAllowlisted([], '+2348012345678')).toBe(false);
    expect(isAllowlisted(['', '+'], '')).toBe(false);
  });

  it('reads a list separated by commas or spaces (a number itself cannot contain spaces)', () => {
    const list = parseAllowlist('2349000000001, +2348012345678 234-802-000-0000');
    expect(isAllowlisted(list, '+2348012345678')).toBe(true);
    expect(isAllowlisted(list, '2348020000000')).toBe(true);
  });

  it('the list for the database holds the same numbers, and guesses nothing', () => {
    expect(allowlistPhones(['2348012345678', '+2348012345678', '234-801-234-5678', '', '+'])).toEqual(['+2348012345678']);
    expect(allowlistPhones(['08031234567'])).toEqual(['+08031234567']);
    expect(allowlistPhones(['+999123456789012'])).toEqual(['+999123456789012']);
  });

  it('the quote decision uses it: a number written without a plus is not turned away', () => {
    const base = {
      lastInboundAt: new Date().toISOString(),
      whatsappEnabled: true,
      freeNudgeAvailable: false,
      liveEnabled: true,
      replyMode: 'allowlist' as const,
      phoneE164: '+2348012345678',
      quietHours: false,
    };
    expect(decideBuyerQuoteDelivery({ ...base, allowlist: new Set(['2348012345678']) })).not.toMatchObject({ reason: 'not_allowlisted' });
    expect(decideBuyerQuoteDelivery({ ...base, allowlist: new Set(['2349999999999']) })).toMatchObject({ reason: 'not_allowlisted' });
  });
});
