import { describe, expect, it, vi } from 'vitest';
import { checkLoginCode, sendLoginCode, type CodeDeps } from '../../../../../supabase/functions/_shared/account-second-code';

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

});
