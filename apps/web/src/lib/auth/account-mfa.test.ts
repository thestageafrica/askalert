import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { freshCheck, replaceRecoveryCodes, turnOff, useRecovery as spendRecovery, verifySecondStep, type MfaDeps } from '../../../../../supabase/functions/_shared/account-mfa';
import { makeRecoveryCodes, normaliseRecoveryCode } from '../../../../../supabase/functions/_shared/recovery-codes';
import { secondStepOwed } from './second-step-owed';
import { secondStepState, usedPassword, tokenClaims } from '../../../../../supabase/functions/_shared/second-step';

const user = { id: 'u1', email: 'a@example.com' };
const session = { access_token: 'a', refresh_token: 'r' };

function make(overrides: Partial<MfaDeps> = {}): MfaDeps {
  let tries = 0;
  return {
    throttleBegin: vi.fn(async () => ++tries <= 5),
    throttleSuccess: vi.fn(async () => {
      tries = 0;
    }),
    verifyCode: vi.fn(async (_factor: string, code: string) => (code === '123456' ? session : null)),
    hasPassword: async () => true,
    checkPassword: async (_email, password) => password === 'right-password',
    consumeEmailCode: async () => false,
    removeFactors: vi.fn(async () => true),
    mayEnrol: async () => true,
    approveFactor: vi.fn(async () => {}),
    newRecoveryCodes: vi.fn(async () => ['aaaaa-bbbbb']),
    useRecoveryCode: spendOnce('aaaaabbbbb'),
    mail: vi.fn(async () => true),
    whatsappNotice: vi.fn(async () => {}),
    ...overrides,
  };
}

function spendOnce(code: string) {
  let spent = false;
  return vi.fn(async (_user: string, typed: string) => {
    if (spent || typed !== code) return false;
    spent = true;
    return true;
  });
}

const given = (password: string, totp: string) => ({ password, totp, emailCode: '' });

describe('two-factor', () => {
  it('locks after five wrong codes, even for the right one', async () => {
    const deps = make();
    for (let i = 0; i < 5; i += 1) {
      expect(await verifySecondStep(deps, user, { verified: 'f', pending: null }, '000000')).toEqual({ ok: false, code: 'wrong_code' });
    }
    expect(await verifySecondStep(deps, user, { verified: 'f', pending: null }, '123456')).toEqual({ ok: false, code: 'locked' });
  });

  it('turns on with the first code and says so once', async () => {
    const deps = make();
    expect(await verifySecondStep(deps, user, { verified: null, pending: 'f' }, '123456')).toEqual({ ok: true, session, recovery_codes: ['aaaaa-bbbbb'] });
    expect(deps.mail).toHaveBeenCalledWith(user.email, 'two_factor_on');
    expect(deps.whatsappNotice).toHaveBeenCalledWith('u1', true);
    const again = make();
    await verifySecondStep(again, user, { verified: 'f', pending: null }, '123456');
    expect(again.mail).not.toHaveBeenCalled();
  });

  it('turns off only with both the password and a code', async () => {
    const deps = make();
    expect(await turnOff(deps, user, 'f', given('wrong', '123456'))).toEqual({ ok: false, code: 'wrong_password' });
    expect(await turnOff(deps, user, 'f', given('right-password', '000000'))).toEqual({ ok: false, code: 'wrong_code' });
    expect(deps.removeFactors).not.toHaveBeenCalled();
    expect(await turnOff(deps, user, 'f', given('right-password', '123456'))).toEqual({ ok: true });
    expect(deps.mail).toHaveBeenCalledWith(user.email, 'two_factor_off');
  });

  it('takes a recovery code once, emails, and locks after five wrong ones', async () => {
    const deps = make();
    expect(await spendRecovery(deps, user, 'AAAAA BBBBB')).toEqual({ ok: true });
    expect(deps.mail).toHaveBeenCalledWith(user.email, 'recovery_used');
    expect(await spendRecovery(deps, user, 'aaaaa-bbbbb')).toEqual({ ok: false, code: 'wrong_recovery_code' });
    for (let i = 0; i < 4; i += 1) await spendRecovery(deps, user, 'nope');
    expect(await spendRecovery(deps, user, 'aaaaa-bbbbb')).toEqual({ ok: false, code: 'locked' });
  });

  it('needs a current code for new codes, and lets a recovery code stand in when turning off', async () => {
    const deps = make();
    expect(await replaceRecoveryCodes(deps, user, 'f', '000000')).toEqual({ ok: false, code: 'wrong_code' });
    expect(deps.newRecoveryCodes).not.toHaveBeenCalled();
    expect(await turnOff(deps, user, 'f', given('right-password', 'aaaaa-bbbbb'))).toEqual({ ok: true });
  });

  it('makes ten different codes with no look-alike letters', () => {
    const codes = makeRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[2-9a-hjkmnp-z]{5}-[2-9a-hjkmnp-z]{5}$/);
    expect(normaliseRecoveryCode(' AB2CD-ef3gh ')).toBe('ab2cdef3gh');
  });

  it('asks the server about a password session or an enrolled account, not once the app code is in', () => {
    const access_token = (aal: string, method = 'otp') => `x.${Buffer.from(JSON.stringify({ aal, amr: [{ method }] })).toString('base64url')}.y`;
    const enrolled = { factors: [{ status: 'verified' }] };
    expect(secondStepOwed(null)).toBe(false);
    expect(secondStepOwed({ access_token: access_token('aal1'), user: {} })).toBe(false);
    expect(secondStepOwed({ access_token: access_token('aal1', 'password'), user: {} })).toBe(true);
    expect(secondStepOwed({ access_token: access_token('aal1'), user: enrolled })).toBe(true);
    expect(secondStepOwed({ access_token: access_token('aal2', 'password'), user: enrolled })).toBe(false);
  });

  it('hands the database the session, its level and whether a password opened it', async () => {
    const token = `x.${Buffer.from(JSON.stringify({ aal: 'aal1', session_id: 's', amr: [{ method: 'password' }] })).toString('base64url')}.y`;
    const lookup = vi.fn(async () => ({ ok: false, need: 'code' as const }));
    expect(await secondStepState({ id: 'u1' }, token, lookup)).toEqual({ ok: false, need: 'code' });
    expect(lookup).toHaveBeenCalledWith('u1', 's', 'aal1', true);
    expect(usedPassword(tokenClaims('not-a-token'))).toBe(false);
  });

  it('sets up an authenticator only in a session that had already passed', async () => {
    const early = make({ mayEnrol: async () => false });
    expect(await verifySecondStep(early, user, { verified: null, pending: 'f' }, '123456')).toEqual({ ok: false, code: 'second_step_required' });
    expect(early.verifyCode).not.toHaveBeenCalled();
    const deps = make();
    await verifySecondStep(deps, user, { verified: null, pending: 'f' }, '123456');
    expect(deps.approveFactor).toHaveBeenCalledWith('u1', 'f');
  });
});

describe('payout account change', () => {
  it('is saved only after the fresh check, which asks for a code where two-factor is on', async () => {
    const deps = make();
    expect(await freshCheck(deps, user, 'f', given('right-password', ''))).toEqual({ ok: false, code: 'wrong_code' });
    const source = readFileSync(join(__dirname, '../../../../../supabase/functions/vendor-bank/index.ts'), 'utf8');
    const check = source.indexOf('await freshCheck(');
    expect(check).toBeGreaterThan(-1);
    for (const change of ["'service_vendor_bank_queue_review'", "flw('/subaccounts'", "'service_vendor_bank_confirm'"]) {
      expect(source.indexOf(change)).toBeGreaterThan(check);
    }
  });
});
