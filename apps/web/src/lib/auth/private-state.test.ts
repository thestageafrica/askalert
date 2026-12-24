import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkEmailRoute, readCheckEmail } from './email-handoff';
import { markResendSent, purgeStoredResendKeys, resendCooldownRemaining } from './resend-cooldown';

function fakeStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('no email in the address or browser storage', () => {
  it('the check-email route carries nothing, and the page state is kept in memory', () => {
    expect(checkEmailRoute({ email: 'a@example.test', kind: 'magiclink', next: '/app/' })).toBe('/auth/check-email/');
    expect(readCheckEmail()).toEqual({ email: 'a@example.test', kind: 'magiclink', next: '/app/' });
  });

  it('the resend cooldown works without writing the email to localStorage', () => {
    const localStorage = fakeStorage();
    vi.stubGlobal('window', { localStorage });
    markResendSent('a@example.test', 1000);
    expect(resendCooldownRemaining('A@example.test', 2000)).toBe(59_000);
    expect([...localStorage.data.keys()].join()).not.toContain('@');
  });

  it('removes the email keys that earlier versions stored', () => {
    const localStorage = fakeStorage({ 'askalert.auth.resend.a@example.test': '1', 'askalert.device_id': 'x' });
    vi.stubGlobal('window', { localStorage });
    purgeStoredResendKeys();
    expect([...localStorage.data.keys()]).toEqual(['askalert.device_id']);
  });
});
