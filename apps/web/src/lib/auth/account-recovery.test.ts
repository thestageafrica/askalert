import { describe, expect, it, vi } from 'vitest';
import { forgotPassword, resetPassword, type RecoveryDeps } from '../../../../../supabase/functions/_shared/account-recovery';

const queued: Promise<void>[] = [];

const make = (over: Partial<RecoveryDeps> = {}): RecoveryDeps => ({
  verifyCaptcha: async () => true,
  throttleBegin: async () => ({ status: 'ok' }),
  emailForPhone: async (phone) => (phone === '+2348030000001' ? 'known@example.com' : null),
  newToken: () => 'tok',
  issueLink: vi.fn(async (email: string) => email === 'known@example.com'),
  linkOwner: async (token) => (token === 'tok' ? { email: 'known@example.com', phone: '+2348031234567' } : null),
  consumeLink: vi.fn(async (token: string) => (token === 'tok' ? { id: 'u1', email: 'known@example.com' } : null)),
  setPassword: vi.fn(async () => true),
  passwordSession: async () => ({ access_token: 'a', refresh_token: 'r' }),
  signOut: vi.fn(async () => undefined),
  mail: vi.fn(async () => true),
  later: (work) => queued.push(work),
  ...over,
});

const ask = (identifier: string) => ({ identifier, captchaToken: 't', device: 'd', ip: 'i' });

describe('forgot password', () => {
  it('answers the same for anyone, and mails only a real account', async () => {
    for (const [identifier, mails] of [['known@example.com', 1], ['0803 000 0001', 1], ['stranger@example.com', 0], ['0803 000 0009', 0], ['nonsense', 0]] as const) {
      const deps = make();
      expect(await forgotPassword(deps, ask(identifier))).toEqual({ ok: true });
      await Promise.all(queued.splice(0));
      expect(deps.mail).toHaveBeenCalledTimes(mails);
    }
  });

  it('sends nothing when locked', async () => {
    const deps = make({ throttleBegin: async () => ({ status: 'locked' }) });
    expect(await forgotPassword(deps, ask('known@example.com'))).toEqual({ ok: false, code: 'locked' });
    expect(queued).toHaveLength(0);
  });
});

describe('setting a new password from the link', () => {
  it('keeps the link when the password is refused, and says when the link is no good', async () => {
    const deps = make();
    expect(await resetPassword(deps, 'tok', 'short')).toEqual({ ok: false, code: 'too_short' });
    expect(deps.consumeLink).not.toHaveBeenCalled();
    expect(await resetPassword(deps, 'other', 'river-lamp-orbit-9')).toEqual({ ok: false, code: 'bad_link' });
    expect(deps.setPassword).not.toHaveBeenCalled();
  });

  it('refuses the person\'s own details and keeps the link', async () => {
    const deps = make();
    for (const password of ['known-and-more-1', 'my-8031234567-pw']) {
      expect(await resetPassword(deps, 'tok', password)).toEqual({ ok: false, code: 'too_personal' });
    }
    expect(deps.consumeLink).not.toHaveBeenCalled();
  });

  it('ends every session and emails', async () => {
    const deps = make();
    expect(await resetPassword(deps, 'tok', 'river-lamp-orbit-9')).toEqual({ ok: true });
    expect(deps.signOut).toHaveBeenCalledWith('a', 'global');
    expect(deps.mail).toHaveBeenCalledWith('known@example.com', 'password_changed');
  });
});
