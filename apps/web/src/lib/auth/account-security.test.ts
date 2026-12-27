import { describe, expect, it, vi } from 'vitest';
import { freshCheck, type MfaDeps } from '../../../../../supabase/functions/_shared/account-mfa';
import { emailCode, removeNumber, type RemoveNumberDeps } from '../../../../../supabase/functions/_shared/account-security';

const user = { id: 'u1', email: 'someone@example.com' };

const make = (over: Partial<RemoveNumberDeps> = {}): RemoveNumberDeps => ({
  hasPassword: async () => true,
  issueCode: async () => true,
  removeNumber: vi.fn(async () => ({ ok: true })),
  clearPhoneMetadata: vi.fn(async () => undefined),
  mail: vi.fn(async () => true),
  newCode: () => '123456',
  ...over,
});

const proofs = (over: Partial<MfaDeps> = {}): MfaDeps => ({
  throttleBegin: async () => true,
  throttleSuccess: async () => {},
  verifyCode: async (_factor, code) => (code === '654321' ? { access_token: 'a', refresh_token: 'r' } : null),
  hasPassword: async () => true,
  checkPassword: async (_email, password) => password === 'right-password',
  consumeEmailCode: async (_id, code) => code === '123456',
  removeFactors: async () => true,
  mayEnrol: async () => true,
  approveFactor: async () => {},
  newRecoveryCodes: async () => [],
  useRecoveryCode: async () => false,
  mail: async () => true,
  whatsappNotice: async () => {},
  ...over,
});

const check = (password: string, emailed = '', totp = '', factor: string | null = null, over: Partial<MfaDeps> = {}) => () =>
  freshCheck(proofs(over), user, factor, { password, emailCode: emailed, totp });

describe('removing a WhatsApp number', () => {
  it('needs the password, then removes and emails', async () => {
    const deps = make();
    expect(await removeNumber(deps, user, check('wrong'))).toEqual({ ok: false, code: 'wrong_password' });
    expect(await removeNumber(deps, user, check('', '123456'))).toEqual({ ok: false, code: 'wrong_password' });
    expect(deps.removeNumber).not.toHaveBeenCalled();
    expect(await removeNumber(deps, user, check('right-password'))).toEqual({ ok: true });
    expect(deps.mail).toHaveBeenCalledWith(user.email, 'number_removed');
  });

  it('needs a two-factor code too where it is on', async () => {
    const deps = make();
    expect(await removeNumber(deps, user, check('right-password', '', '', 'f'))).toEqual({ ok: false, code: 'wrong_code' });
    expect(deps.removeNumber).not.toHaveBeenCalled();
    expect(await removeNumber(deps, user, check('right-password', '', '654321', 'f'))).toEqual({ ok: true });
  });

  it('asks an account with no password for the emailed code', async () => {
    const none = { hasPassword: async () => false };
    const deps = make(none);
    expect(await emailCode(deps, user)).toEqual({ ok: true });
    expect(await removeNumber(deps, user, check('', '000000', '', null, none))).toEqual({ ok: false, code: 'wrong_email_code' });
    expect(await removeNumber(deps, user, check('', '123456', '', null, none))).toEqual({ ok: true });
    expect(await emailCode(make(), user)).toEqual({ ok: false, code: 'use_password' });
  });

  it('passes on a refusal and sends nothing', async () => {
    const deps = make({ removeNumber: async () => ({ ok: false, reason: 'active_booking' }) });
    expect(await removeNumber(deps, user, check('right-password'))).toEqual({ ok: false, code: 'active_booking' });
    expect(deps.mail).not.toHaveBeenCalled();
    expect(await removeNumber(make(), user, check('right-password', '', '', null, { throttleBegin: async () => false }))).toEqual({ ok: false, code: 'locked' });
  });
});
