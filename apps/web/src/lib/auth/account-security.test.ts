import { describe, expect, it, vi } from 'vitest';
import { emailCode, removeNumber, type RemoveNumberDeps } from '../../../../../supabase/functions/_shared/account-security';

const user = { id: 'u1', email: 'someone@example.com' };

const make = (over: Partial<RemoveNumberDeps> = {}): RemoveNumberDeps => ({
  hasPassword: async () => true,
  checkPassword: vi.fn(async (_email: string, password: string) => password === 'right-password'),
  throttleBegin: async () => ({ status: 'ok' }),
  throttleSuccess: vi.fn(async () => undefined),
  issueCode: async () => true,
  consumeCode: vi.fn(async (_id: string, code: string) => code === '123456'),
  removeNumber: vi.fn(async () => ({ ok: true })),
  clearPhoneMetadata: vi.fn(async () => undefined),
  mail: vi.fn(async () => true),
  newCode: () => '123456',
  sleep: async () => undefined,
  ...over,
});

describe('removing a WhatsApp number', () => {
  it('needs the password, then removes and emails', async () => {
    const deps = make();
    expect(await removeNumber(deps, user, 'wrong', '')).toEqual({ ok: false, code: 'wrong_password' });
    expect(await removeNumber(deps, user, '', '123456')).toEqual({ ok: false, code: 'wrong_password' });
    expect(deps.removeNumber).not.toHaveBeenCalled();
    expect(await removeNumber(deps, user, 'right-password', '')).toEqual({ ok: true });
    expect(deps.mail).toHaveBeenCalledWith(user.email, 'number_removed');
  });

  it('asks an account with no password for the emailed code', async () => {
    const deps = make({ hasPassword: async () => false });
    expect(await emailCode(deps, user)).toEqual({ ok: true });
    expect(await removeNumber(deps, user, '', '000000')).toEqual({ ok: false, code: 'wrong_code' });
    expect(await removeNumber(deps, user, '', '123456')).toEqual({ ok: true });
    expect(await emailCode(make(), user)).toEqual({ ok: false, code: 'use_password' });
  });

  it('passes on a refusal and sends nothing', async () => {
    const deps = make({ removeNumber: async () => ({ ok: false, reason: 'active_booking' }) });
    expect(await removeNumber(deps, user, 'right-password', '')).toEqual({ ok: false, code: 'active_booking' });
    expect(deps.mail).not.toHaveBeenCalled();
    expect(await removeNumber(make({ throttleBegin: async () => ({ status: 'locked' }) }), user, 'right-password', '')).toEqual({ ok: false, code: 'locked' });
  });
});
