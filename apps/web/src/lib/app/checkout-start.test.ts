import { describe, expect, it } from 'vitest';
import { NO_PAYMENT_FAILURE, describeCheckoutFailure } from './checkout-start';

const GENERIC = 'Could not start checkout right now.';

describe('describeCheckoutFailure: every way the pull-up start can fail has its own reason', () => {
  const cases: Array<[string, string, string]> = [
    ['no session', 'not_signed_in', 'sign_in'],
    ['expired token', 'JWT expired', 'sign_in'],
    ['quote already booked', 'already_booked', 'open_request'],
    ['quote no longer open', 'quote_not_acceptable', 'open_request'],
    ['offer taken', 'offer_not_pending', 'open_request'],
    ['quote not on this account', 'not_authorised', 'open_request'],
    ['payment not due yet', 'payment_not_allowed_now', 'open_request'],
    ['payments not configured', 'payments_not_configured', 'none'],
    ['no connection', 'TypeError: Failed to fetch', 'continue'],
    ['unknown code', 'something_new_happened', 'continue'],
    ['no message at all', '', 'continue'],
  ];
  for (const [name, message, action] of cases) {
    it(`${name}: specific words, never the generic message`, () => {
      const f = describeCheckoutFailure(message);
      expect(f.text).not.toBe(GENERIC);
      expect(f.text.length).toBeGreaterThan(10);
      expect(f.action).toBe(action);
    });
  }

  it('an unknown code is named so support can find it, and the retry is Continue payment', () => {
    const f = describeCheckoutFailure('something_new_happened');
    expect(f.text).toContain('something_new_happened');
    expect(f.text).toContain('Continue payment');
  });

  it('a payment that came back without an id offers Continue payment', () => {
    expect(NO_PAYMENT_FAILURE.action).toBe('continue');
  });

  it('no sentence shows a raw database word other than the unknown-code case', () => {
    for (const m of ['already_booked', 'quote_not_acceptable', 'not_signed_in', 'payment_not_allowed_now']) {
      expect(describeCheckoutFailure(m).text).not.toMatch(/_/);
    }
  });
});
