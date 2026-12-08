import { describe, it, expect } from 'vitest';
import { resolveLink, deepLinkForEvent, modeFromLink } from '../resolve-link';

// All 20 events in the matrix with their expected modes.
// Events not yet seeded (8–20) are covered by deepLinkForEvent.
const MATRIX_EVENTS: Array<{ key: string; mode: 'buyer' | 'vendor' | 'account' }> = [
  { key: 'admin.reset_usage',      mode: 'buyer' },
  { key: 'admin.reset_usage',      mode: 'vendor' },
  { key: 'admin.grant_plan',       mode: 'buyer' },
  { key: 'admin.grant_plan',       mode: 'vendor' },
  { key: 'admin.revoke_plan',      mode: 'buyer' },
  { key: 'admin.revoke_plan',      mode: 'vendor' },
  { key: 'admin.grant_credits',    mode: 'buyer' },
  { key: 'admin.grant_credits',    mode: 'vendor' },
  { key: 'admin.revoke_credits',   mode: 'buyer' },
  { key: 'admin.revoke_credits',   mode: 'vendor' },
  { key: 'admin.suspend_user',     mode: 'buyer' },
  { key: 'admin.unsuspend_user',   mode: 'buyer' },
  { key: 'vendor.approved',        mode: 'vendor' },
  { key: 'vendor.needs_info',      mode: 'vendor' },
  { key: 'vendor.rejected',        mode: 'vendor' },
  { key: 'payment.received',       mode: 'buyer' },
  { key: 'payment.failed',         mode: 'buyer' },
  { key: 'purchase.confirmed',     mode: 'buyer' },
  { key: 'purchase.confirmed',     mode: 'vendor' },
  { key: 'plan.expiring',          mode: 'buyer' },
  { key: 'plan.expiring',          mode: 'vendor' },
  { key: 'credits.low',            mode: 'buyer' },
  { key: 'credits.low',            mode: 'vendor' },
  { key: 'credits.empty',          mode: 'buyer' },
  { key: 'credits.empty',          mode: 'vendor' },
  { key: 'refund.issued',          mode: 'buyer' },
  { key: 'booking.paid.vendor',    mode: 'vendor' },
  { key: 'job.complete.vendor',    mode: 'vendor' },
  { key: 'payout.processing',      mode: 'vendor' },
  { key: 'payout.paid',            mode: 'vendor' },
  { key: 'payout.failed',          mode: 'vendor' },
  { key: 'payout.held',            mode: 'buyer' },
  { key: 'payout.held',            mode: 'vendor' },
  { key: 'bank.verified',          mode: 'vendor' },
  { key: 'bank.name_mismatch',     mode: 'vendor' },
];

const VALID_BUYER_PREFIXES = ['/app/'];
const VALID_VENDOR_PREFIXES = ['/vendor/'];

describe('deepLinkForEvent', () => {
  for (const { key, mode } of MATRIX_EVENTS) {
    it(`${key} (${mode}) returns a valid path with trailing slash`, () => {
      const link = deepLinkForEvent(key, mode);
      expect(link, `${key}/${mode} returned undefined`).toBeTruthy();
      expect(link, `${key}/${mode} must end with /`).toMatch(/\/$/);

      // Buyer events must use buyer paths, vendor events must use vendor paths
      if (mode === 'vendor') {
        expect(
          VALID_VENDOR_PREFIXES.some((p) => link.startsWith(p)),
          `${key}/${mode} must start with /vendor/ — got "${link}"`,
        ).toBe(true);
      } else {
        expect(
          VALID_BUYER_PREFIXES.some((p) => link.startsWith(p)),
          `${key}/${mode} must start with /app/ — got "${link}"`,
        ).toBe(true);
      }
    });
  }
});

describe('resolveLink', () => {
  it('buyer plan page', () => {
    expect(resolveLink('plan')).toBe('/app/plan/');
  });
  it('buyer credits page', () => {
    expect(resolveLink('credits')).toBe('/app/credits/');
  });
  it('buyer help page', () => {
    expect(resolveLink('help')).toBe('/app/help/');
  });
  it('request detail with id', () => {
    expect(resolveLink('request_detail', { id: 'abc123' })).toBe(
      '/app/request/open/?id=abc123',
    );
  });
  it('request detail without id falls back to list', () => {
    expect(resolveLink('request_detail')).toBe('/app/requests/');
  });
  it('vendor profile', () => {
    expect(resolveLink('vendor_profile')).toBe('/vendor/profile/');
  });
  it('vendor plan', () => {
    expect(resolveLink('vendor_plan')).toBe('/vendor/plan/');
  });
  it('vendor earnings', () => {
    expect(resolveLink('vendor_earnings')).toBe('/vendor/earnings/');
  });
  it('unknown route returns undefined', () => {
    // @ts-expect-error intentional unknown key
    expect(resolveLink('unknown_route')).toBeUndefined();
  });
});

describe('modeFromLink', () => {
  it('vendor path → vendor', () => {
    expect(modeFromLink('/vendor/plan/')).toBe('vendor');
  });
  it('buyer path → buyer', () => {
    expect(modeFromLink('/app/plan/')).toBe('buyer');
  });
  it('other path → buyer', () => {
    expect(modeFromLink('/auth/sign-in/')).toBe('buyer');
  });
});

describe('vendor events stay in vendor paths', () => {
  it('vendor.approved opens vendor home, not buyer', () => {
    const link = deepLinkForEvent('vendor.approved', 'vendor');
    expect(link.startsWith('/vendor/')).toBe(true);
  });
  it('admin.reset_usage in vendor mode opens vendor plan', () => {
    const link = deepLinkForEvent('admin.reset_usage', 'vendor');
    expect(link).toBe('/vendor/plan/');
  });
  it('admin.reset_usage in buyer mode opens buyer plan', () => {
    const link = deepLinkForEvent('admin.reset_usage', 'buyer');
    expect(link).toBe('/app/plan/');
  });
});
