import { describe, expect, it } from 'vitest';
import { CROSS_TAB_MESSAGE, crossTabChange } from './cross-tab';
import { safeNextPath } from './safe-next';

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
