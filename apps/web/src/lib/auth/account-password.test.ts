import { describe, expect, it, vi } from 'vitest';
import { changePassword, type PasswordDeps } from '../../../../../supabase/functions/_shared/account-password';
import { COMMON_PASSWORDS } from '../../../../../supabase/functions/_shared/common-passwords';
import { passwordProblem } from '../../../../../supabase/functions/_shared/password-rules';

const user = { id: 'u1', email: 'someone@example.com' };

const make = (over: Partial<PasswordDeps> = {}): PasswordDeps => ({
  hasPassword: async () => true,
  checkPassword: async (_email, password) => password === 'old-password-ok',
  throttleBegin: async () => ({ status: 'ok' }),
  throttleSuccess: async () => undefined,
  setPassword: vi.fn(async () => true),
  passwordSession: async () => ({ access_token: 'new', refresh_token: 'r' }),
  signOut: vi.fn(async () => undefined),
  mail: vi.fn(async () => true),
  sleep: async () => undefined,
  ...over,
});

describe('password rules', () => {
  it('asks for ten characters and refuses common ones, whatever the case', () => {
    expect(passwordProblem('Short1!')).toBe('too_short');
    expect(passwordProblem('Password123')).toBe('too_common');
    expect(passwordProblem('x'.repeat(73))).toBe('too_long');
    expect(passwordProblem('river-lamp-orbit-9')).toBeNull();
    expect(COMMON_PASSWORDS.size).toBeGreaterThan(900);
  });
});

describe('changing the password', () => {
  it('refuses a wrong current password and changes nothing', async () => {
    const deps = make();
    expect(await changePassword(deps, user, 'nope', 'river-lamp-orbit-9')).toEqual({ ok: false, code: 'wrong_password' });
    expect(deps.setPassword).not.toHaveBeenCalled();
    expect(await changePassword(make({ throttleBegin: async () => ({ status: 'locked' }) }), user, 'old-password-ok', 'x')).toEqual({ ok: false, code: 'locked' });
  });

  it('ends the other sessions, keeps a fresh one here and emails', async () => {
    const deps = make();
    const reply = await changePassword(deps, user, 'old-password-ok', 'river-lamp-orbit-9');
    expect(reply).toEqual({ ok: true, session: { access_token: 'new', refresh_token: 'r' } });
    expect(deps.signOut).toHaveBeenCalledWith('new', 'others');
    expect(deps.mail).toHaveBeenCalledWith(user.email, 'password_changed');
  });
});
