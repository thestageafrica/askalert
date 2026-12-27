import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { twoFactorBannerShows } from './two-factor-banner';

const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');

describe('two-factor banner', () => {
  it('shows to a signed-in person without two-factor and goes once it is on', () => {
    expect(twoFactorBannerShows([], true, '/app/')).toBe(true);
    expect(twoFactorBannerShows(undefined, true, '/vendor/earnings/')).toBe(true);
    expect(twoFactorBannerShows([{ status: 'unverified' }], true, '/app/')).toBe(true);
    expect(twoFactorBannerShows([{ status: 'verified' }], true, '/app/')).toBe(false);
    expect(twoFactorBannerShows([], false, '/app/')).toBe(false);
    expect(twoFactorBannerShows([], true, '/checkout/')).toBe(false);
    expect(twoFactorBannerShows([], true, '/app/payment/return/')).toBe(false);
  });

  it('is in both signed-in shells, with no dismiss control', () => {
    expect(read('../app/buyer-app-shell.tsx')).toContain('<TwoFactorBanner />');
    expect(read('../vendor/vendor-app-shell.tsx')).toContain('<TwoFactorBanner />');
    expect(read('two-factor-banner.tsx')).not.toMatch(/<button|onClick|Dismiss/);
  });
});
