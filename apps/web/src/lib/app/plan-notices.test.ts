import { describe, expect, it } from 'vitest';
import { limitNotice, planOffer, usageLink } from './plan-notices';

const at = (mode: 'buyer' | 'vendor', used: number, balanceMinor: number, extraPriceMinor: number | null = 20000) =>
  limitNotice({ mode, used, limit: 10, balanceMinor, extraPriceMinor });

describe('limit messages', () => {
  for (const mode of ['buyer', 'vendor'] as const) {
    const word = mode === 'buyer' ? 'request' : 'lead';
    it(`covers each combination in ${mode} mode`, () => {
      expect(at(mode, 2, 0).kind).toBe('none');
      expect(at(mode, 8, 60000)).toMatchObject({ kind: 'covered', line: `After your plan ${word}s, each extra ${word} uses credit. You have enough for 3 more.` });
      expect(at(mode, 10, 20000).kind).toBe('covered');
      expect(at(mode, 8, 19999).kind).toBe('warn');
      expect(at(mode, 10, 19999)).toMatchObject({ kind: 'empty', line: `You have used your ${word}s. Top up or upgrade to carry on.` });
      expect(at(mode, 10, 100000, 0).kind).toBe('empty');
      expect(at(mode, 10, 0, null).kind).toBe('none');
    });
  }
});

describe('plan offer', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const offer = (mode: 'buyer' | 'vendor', planSlug: string, endsAt: string | null) => planOffer({ mode, planSlug, endsAt, now });
  it('does not offer a plan already held, offers renewal near the end, and handles no end date', () => {
    expect(offer('buyer', 'buyer_free', '2026-12-20T00:00:00Z')).toBe('get');
    expect(offer('buyer', 'buyer_starter', '2026-12-20T00:00:00Z')).toBe('none');
    expect(offer('buyer', 'buyer_starter', '2026-12-05T00:00:00Z')).toBe('renew');
    expect(offer('vendor', 'vendor_pro', '2026-11-30T00:00:00Z')).toBe('renew');
    expect(offer('vendor', 'vendor_pro', null)).toBe('none');
  });
});

describe('usage link', () => {
  it('shows for each side only while the switch is on', () => {
    expect(usageLink('buyer', { usage_history: true })).toBe('/app/usage/');
    expect(usageLink('vendor', { usage_history: true })).toBe('/vendor/usage/');
    expect(usageLink('buyer', {})).toBeNull();
    expect(usageLink('vendor', null)).toBeNull();
  });
});
