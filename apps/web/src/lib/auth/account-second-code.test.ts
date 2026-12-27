import { describe, expect, it, vi } from 'vitest';
import { checkLoginCode, deviceLabels, sendLoginCode, tellOfNewDevice, type CodeDeps } from '../../../../../supabase/functions/_shared/account-second-code';

const user = { id: 'u1', email: 'a@example.com' };

function make(): CodeDeps {
  let tries = 0;
  let spent = false;
  return {
    issue: vi.fn(async () => true),
    consume: vi.fn(async (_id: string, code: string) => !spent && code === '123456' && (spent = true)),
    throttleBegin: async () => ++tries <= 5,
    throttleSuccess: async () => {
      tries = 0;
    },
    mail: vi.fn(async () => true),
    newCode: () => '123456',
  };
}

describe('emailed second-step code', () => {
  it('is emailed, works once, and five wrong tries lock', async () => {
    const deps = make();
    expect(await sendLoginCode(deps, user)).toEqual({ ok: true });
    expect(deps.mail).toHaveBeenCalledWith(user.email, 'login_code', { code: '123456' });
    expect(await checkLoginCode(deps, user, '123456')).toEqual({ ok: true });
    expect(await checkLoginCode(deps, user, '123456')).toEqual({ ok: false, code: 'wrong_code' });
    for (let i = 0; i < 4; i += 1) await checkLoginCode(deps, user, '000000');
    expect(await checkLoginCode(deps, user, '000000')).toEqual({ ok: false, code: 'locked' });
  });

  it('says so when three have been sent', async () => {
    const deps = { ...make(), issue: async () => false };
    expect(await sendLoginCode(deps, user)).toEqual({ ok: false, code: 'too_many_sends' });
  });

  it('emails about a new device after a second step, or once other devices are known', async () => {
    const deps = make();
    const fresh = { is_new: true, had_others: false, trusted: false };
    await tellOfNewDevice(deps, user, fresh, 'Chrome on Windows', false);
    await tellOfNewDevice(deps, user, { ...fresh, is_new: false, had_others: true }, 'x', true);
    expect(deps.mail).not.toHaveBeenCalled();
    await tellOfNewDevice(deps, user, fresh, 'Chrome on Windows', true);
    await tellOfNewDevice(deps, user, { ...fresh, had_others: true }, 'Safari on iOS', false);
    expect(deps.mail).toHaveBeenCalledTimes(2);
    expect(deviceLabels('Mozilla/5.0 (Windows NT 10.0) AppleWebKit Chrome/120 Safari/537')).toEqual({ browser: 'Chrome', os: 'Windows' });
  });
});
