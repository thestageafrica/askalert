import { describe, expect, it } from 'vitest';
import { CROSS_TAB_MESSAGE, crossTabChange } from './cross-tab';
import { SIGN_IN_RETURN_PREFIXES, safeNextPath } from './safe-next';
import { SERVED_PATHS } from '@askalert/core';

const base = { previousUserId: 'a', nextUserId: 'a', localAction: false };

describe('crossTabChange', () => {
  it('flags another account signing in', () => {
    expect(crossTabChange({ ...base, event: 'SIGNED_IN', nextUserId: 'b' })).toBe('other_account');
    expect(crossTabChange({ ...base, event: 'TOKEN_REFRESHED', nextUserId: 'b' })).toBe('other_account');
  });
  it('flags a sign-out in another tab', () => {
    expect(crossTabChange({ ...base, event: 'SIGNED_OUT', nextUserId: null })).toBe('signed_out');
  });
  it('ignores the same account refreshing or signing in again', () => {
    expect(crossTabChange({ ...base, event: 'SIGNED_IN' })).toBeNull();
    expect(crossTabChange({ ...base, event: 'TOKEN_REFRESHED' })).toBeNull();
    expect(crossTabChange({ ...base, event: 'INITIAL_SESSION' })).toBeNull();
  });
  it('ignores a tab that was not signed in, and this tab\'s own sign-in or sign-out', () => {
    expect(crossTabChange({ ...base, event: 'SIGNED_IN', previousUserId: null, nextUserId: 'b' })).toBeNull();
    expect(crossTabChange({ ...base, event: 'SIGNED_OUT', nextUserId: null, localAction: true })).toBeNull();
    expect(crossTabChange({ ...base, event: 'SIGNED_IN', nextUserId: 'b', localAction: true })).toBeNull();
  });
  it('has the agreed banner words', () => {
    expect(CROSS_TAB_MESSAGE.other_account).toBe('You signed in as someone else in another tab. Reload to continue.');
    expect(CROSS_TAB_MESSAGE.signed_out).toBe('You were signed out. Reload to sign in again.');
  });
});

describe('safeNextPath', () => {
  it('keeps an in-app path with its query string', () => {
    expect(safeNextPath('/app/requests/detail/?id=abc')).toBe('/app/requests/detail/?id=abc');
    expect(safeNextPath('/vendor/leads/detail/?id=abc')).toBe('/vendor/leads/detail/?id=abc');
  });
  it('refuses other sites and tricks', () => {
    for (const bad of [null, '', 'https://x.example/app/', '//x.example/app/', '/app/\\x', '/other/', '/app', '/app/\n']) {
      expect(safeNextPath(bad as string | null), String(bad)).toBe('/app/');
    }
  });
});

describe('sign-in return routes', () => {
  // Every page the site serves that a message or email can open, other than the unsubscribe page, which needs no sign-in, and the leaving page, which only the app itself opens.
  it('accepts every served page a signed-out person can be sent to, with its query string', () => {
    for (const path of SERVED_PATHS.filter((p) => !['/unsubscribe/', '/leaving/'].includes(p))) {
      const withQuery = `${path}?id=abc-123`;
      expect(safeNextPath(withQuery), path).toBe(withQuery);
    }
  });
  it('accepts the named entry routes', () => {
    for (const route of [
      '/checkout/?id=3f2c9a1e-0000-4000-8000-000000000000',
      '/app/payment/return/?tx_ref=ref_1',
      '/app/request/open/?id=abc',
      '/vendor/onboarding/',
      '/vendor/bookings/detail/?id=abc',
      '/auth/claim/?token=abc123',
    ]) {
      expect(safeNextPath(route), route).toBe(route);
    }
    expect([...SIGN_IN_RETURN_PREFIXES]).toEqual(['/app/', '/vendor/', '/checkout/', '/auth/claim/']);
  });
  it('still rejects other sites, tricks and the sign-in pages themselves', () => {
    for (const bad of [
      'https://evil.test/checkout/', '//evil.test/checkout/', 'javascript:alert(1)', '/checkout', '/checkout\\evil', '/auth/sign-in/', '/auth/reset-password/',
      '/auth/callback/', '/admin/', '/unsubscribe/?t=1', '/app', '/', '', null, undefined, '/checkout/\n',
    ]) {
      expect(safeNextPath(bad as string | null | undefined), String(bad)).toBe('/app/');
    }
  });
});
