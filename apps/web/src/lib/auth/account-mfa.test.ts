import { describe, expect, it, vi } from 'vitest';
import { turnOff, verifySecondStep, type MfaDeps } from '../../../../../supabase/functions/_shared/account-mfa';
import { secondStepOk } from '../../../../../supabase/functions/_shared/second-step';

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
    mail: vi.fn(async () => true),
    whatsappNotice: vi.fn(async () => {}),
    ...overrides,
  };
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
    expect(await verifySecondStep(deps, user, { verified: null, pending: 'f' }, '123456')).toEqual({ ok: true, session });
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

  it('asks for the second step only of an account that has an authenticator', async () => {
    const token = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
    const passed = vi.fn(async (_user: string, session_id: string) => session_id === 's-recovered');
    const enrolled = { id: 'u1', factors: [{ id: 'f', status: 'verified' }] };
    expect(await secondStepOk({ id: 'u1', factors: [] }, token({ aal: 'aal1' }), passed)).toBe(true);
    expect(await secondStepOk(enrolled, token({ aal: 'aal1', session_id: 's' }), passed)).toBe(false);
    expect(await secondStepOk(enrolled, token({ aal: 'aal2' }), passed)).toBe(true);
    expect(await secondStepOk(enrolled, token({ aal: 'aal1', session_id: 's-recovered' }), passed)).toBe(true);
  });
});
