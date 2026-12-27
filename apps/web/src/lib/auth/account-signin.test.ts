import { describe, expect, it, vi } from 'vitest';
import { FAILURE_FLOOR_MS, readIdentifier, signIn, type SignInDeps } from '../../../../../supabase/functions/_shared/account-signin';

const session = { access_token: 'a', refresh_token: 'r' };

/** A clock that only the sleeps and the pretend password check move. */
function make(over: Partial<SignInDeps> = {}, checkMs: Record<string, number> = {}) {
  let clock = 0;
  const deps: SignInDeps = {
    verifyCaptcha: async () => true,
    throttleBegin: vi.fn(async () => ({ status: 'ok' as const, delay_ms: 0 })),
    throttleSuccess: vi.fn(async () => undefined),
    emailForPhone: async (phone) => (phone === '+2348030000001' ? 'known@example.com' : null),
    passwordSession: vi.fn(async (email: string, password: string) => {
      clock += checkMs[email] ?? 0;
      return email === 'known@example.com' && password === 'right' ? session : null;
    }),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    ...over,
  };
  return { deps, took: () => clock };
}

const ask = (identifier: string, password = 'wrong') => ({ identifier, password, captchaToken: 't', device: 'd', ip: '1.2.3.4' });

describe('sign-in with email or number', () => {
  it('reads Nigerian numbers in their usual shapes', () => {
    for (const raw of ['0803 000 0001', '2348030000001', '+2348030000001']) {
      expect(readIdentifier(raw)).toEqual({ kind: 'phone', value: '+2348030000001' });
    }
    expect(readIdentifier(' Joy@Example.com ')).toEqual({ kind: 'email', value: 'joy@example.com' });
    expect(readIdentifier('12345').kind).toBe('none');
  });

  it('answers a wrong password and an unknown person alike, in the same time, after a password check', async () => {
    const cases = ['known@example.com', 'stranger@example.com', '0803 000 0002', '12345', '0803 000 0001'];
    for (const identifier of cases) {
      const run = make({}, { 'known@example.com': 400 });
      expect(await signIn(run.deps, ask(identifier))).toEqual({ ok: false, code: 'failed' });
      expect(run.took()).toBe(FAILURE_FLOOR_MS);
      expect(run.deps.passwordSession).toHaveBeenCalledTimes(1);
    }
  });

  it('signs in by number only when it belongs to an account', async () => {
    const run = make();
    expect(await signIn(run.deps, ask('08030000001', 'right'))).toEqual({ ok: true, session });
    expect(run.deps.throttleSuccess).toHaveBeenCalledWith(['id:+2348030000001', 'dev:d'], ['ip:1.2.3.4']);
    expect(run.deps.throttleBegin).toHaveBeenCalledWith(['id:+2348030000001', 'dev:d'], true, ['ip:1.2.3.4']);
    expect(await signIn(make().deps, ask('08030000009', 'right'))).toEqual({ ok: false, code: 'failed' });
  });

  it('gives visitors without a device id no shared device lock', async () => {
    const run = make();
    await signIn(run.deps, { ...ask('known@example.com'), device: '' });
    expect(run.deps.throttleBegin).toHaveBeenCalledWith(['id:known@example.com'], true, ['ip:1.2.3.4']);
  });

  it('checks no password while locked or without the CAPTCHA', async () => {
    for (const [status, code] of [['locked', 'locked'], ['captcha', 'captcha_required']] as const) {
      const run = make({ throttleBegin: async () => ({ status }) });
      expect(await signIn(run.deps, ask('known@example.com', 'right'))).toEqual({ ok: false, code });
      expect(run.deps.passwordSession).not.toHaveBeenCalled();
    }
  });
});
