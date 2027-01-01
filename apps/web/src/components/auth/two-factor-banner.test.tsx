import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TwoFactorBanner, twoFactorBannerShows } from './two-factor-banner';

const account = vi.hoisted(() => ({ user: null as { factors?: { status: string }[] } | null, path: '/app/' }));
vi.mock('../../lib/auth/auth-provider', () => ({ useAuth: () => ({ user: account.user }) }));
vi.mock('next/navigation', () => ({ usePathname: () => account.path }));

const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');
const render = () => renderToStaticMarkup(<TwoFactorBanner />);

describe('two-factor notice', () => {
  beforeEach(() => {
    account.user = { factors: [] };
    account.path = '/app/';
  });

  it('says it in one line of text with a link to the two-factor setting', () => {
    const html = render();
    expect(html).toContain('role="status"');
    expect(html).toContain('Your account is not protected by two-factor authentication.');
    expect(html).toMatch(/<a [^>]*href="\/app\/account\/security\/?#two-factor"[^>]*>Set it up now\.<\/a>/);
    expect(html).toContain('focus-visible:outline-2');
    expect(html).not.toMatch(/<button|truncate|line-clamp|ellipsis/);
  });

  it('goes once two-factor is on', () => {
    account.user = { factors: [{ status: 'verified' }] };
    expect(render()).toBe('');
  });

  it('is not shown signed out, or while paying', () => {
    expect(twoFactorBannerShows([], false, '/app/')).toBe(false);
    expect(twoFactorBannerShows([], true, '/checkout/')).toBe(false);
    expect(twoFactorBannerShows([], true, '/app/payment/return/')).toBe(false);
    expect(twoFactorBannerShows([{ status: 'unverified' }], true, '/vendor/earnings/')).toBe(true);
  });

  it('is not on the account pages, and opens the security page of the side the person is on', () => {
    expect(twoFactorBannerShows([], true, '/app/account/')).toBe(false);
    expect(twoFactorBannerShows([], true, '/vendor/account/security/')).toBe(false);
    account.path = '/vendor/earnings/';
    expect(render()).toMatch(/href="\/vendor\/account\/security\/?#two-factor"/);
  });

  it('is in both signed-in shells, with no dismiss control', () => {
    expect(read('../app/buyer-app-shell.tsx')).toContain('<TwoFactorBanner />');
    expect(read('../vendor/vendor-app-shell.tsx')).toContain('<TwoFactorBanner />');
    expect(read('two-factor-banner.tsx')).not.toMatch(/onClick|Dismiss/);
  });
});
