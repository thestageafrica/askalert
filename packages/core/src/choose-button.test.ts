import { describe, expect, it } from 'vitest';
import { buildWhatsAppQuoteCard, parseChooseButtonReply } from './buyer-milestones';
import { fixAcronyms, titleFromSlug } from './display-label';
import { planVendorStatusEmail } from './vendor-status-delivery';

const REQUEST = '11111111-1111-4111-8111-111111111111';
const QUOTE = '22222222-2222-4222-8222-222222222222';
const option = (quoteId: string) => ({ quoteId, vendorFirstName: 'Ade', amountMinor: 4500000, currency: 'NGN', rating: null, slotLabel: null, reason: null });

describe('a Choose button names its offer and the moment its message was built', () => {
  it('carries the quote and the time, and parses back', () => {
    const card = buildWhatsAppQuoteCard({ requestId: REQUEST, options: [option(QUOTE)], compareUrl: 'https://x.test', formatMoney: (n) => String(n), sentAtMs: 1_700_000_000_999 });
    expect(card.buttons[0]!.id).toBe(`bf:choose:${REQUEST}:1:${QUOTE}:1700000000`);
    expect(card.buttons[0]!.id.length).toBeLessThanOrEqual(256);
    expect(parseChooseButtonReply(card.buttons[0]!.id)).toEqual({ requestId: REQUEST, choice: 1, quoteId: QUOTE, listAtSeconds: 1_700_000_000 });
  });
  it('the old shape still parses, with no offer and no time', () => {
    expect(parseChooseButtonReply(`bf:choose:${REQUEST}:3`)).toEqual({ requestId: REQUEST, choice: 3, quoteId: null, listAtSeconds: null });
  });
  it('refuses malformed buttons', () => {
    for (const bad of [`bf:choose:${REQUEST}:4`, `bf:choose:${REQUEST}:1:notauuid:5`, `bf:choose:${REQUEST}:1:${QUOTE}`, `bf:choose:${REQUEST}:1:${QUOTE}:x`]) {
      expect(parseChooseButtonReply(bad)).toBeNull();
    }
  });
});

describe('AC and the other capitals', () => {
  it('fixes the title-cased word only', () => {
    expect(fixAcronyms('Ac Repair')).toBe('AC Repair');
    expect(fixAcronyms('Ac Servicing, Tv Mounting, Cctv and Dstv')).toBe('AC Servicing, TV Mounting, CCTV and DSTV');
    expect(fixAcronyms('Ace Actor Back tv')).toBe('Ace Actor Back tv');
    expect(titleFromSlug('ac-repair')).toBe('AC Repair');
    expect(titleFromSlug('lekki-phase-1')).toBe('Lekki Phase 1');
  });
});

describe('quiet hours and vendor emails', () => {
  const night = new Date('2026-11-24T20:30:00Z'); // 21:30 in Lagos
  const base = { userId: 'u1', preferencesRow: null, emailVerified: true, emailEnabled: true, notificationType: 'vendor_event' as const, now: night };
  it('holds an ordinary vendor email at night and sends a booking confirmation or visit reminder', () => {
    expect(planVendorStatusEmail(base).action).toBe('hold');
    expect(planVendorStatusEmail({ ...base, ignoreQuietHours: true }).action).toBe('send');
  });
});
