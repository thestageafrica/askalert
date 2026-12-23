import { describe, expect, it } from 'vitest';
import { parseBookingInput } from './booking-wa';
import { parseVendorQuoteReply } from './vendor-quote-parse';

describe('WhatsApp price readers use the one reader', () => {
  it('reads word forms and skips dates', () => {
    expect(parseBookingInput('counter_amount', '45 thousand')).toMatchObject({ amountMinor: 4_500_000 });
    expect(parseBookingInput('price', 'On 12/12/2026 I charge 45k')).toMatchObject({ amountMinor: 4_500_000 });
    expect(parseVendorQuoteReply('On 2026-12-20 the total is N45,000')).toMatchObject({ ok: true, amountMinor: 4_500_000 });
  });
  it('refuses two amounts', () => {
    expect(parseBookingInput('counter_amount', '45k or 60k')).toMatchObject({ ok: false });
    expect(parseVendorQuoteReply('45k or 1.5m').ok).toBe(false);
  });
});
