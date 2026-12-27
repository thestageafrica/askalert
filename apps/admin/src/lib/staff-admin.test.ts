import { describe, expect, it, vi } from 'vitest';
import { acceptLink, emailProblem, invite, openLink, resend, setRole, type AcceptDeps, type StaffDeps } from '../../../../supabase/functions/_shared/staff-admin';
import { maskedPayload } from './staff-admin';

const TOKEN = 'ab'.repeat(32);

function staffDeps(over: Partial<StaffDeps> = {}): StaffDeps {
  return {
    freshCheck: vi.fn(async () => ({ ok: true })),
    newToken: () => TOKEN,
    hash: async (t) => `h:${t}`,
    create: vi.fn(async (email: string) => ({ ok: true, email, hours: 48 })),
    resend: vi.fn(async () => ({ ok: true, email: 'a@example.com', hours: 48 })),
    roleOfInvitation: async () => 'admin_super' as const,
    ensureAccount: async () => true,
    mail: vi.fn(async () => true),
    origin: 'https://admin.askalert.com',
    ...over,
  };
}

const asked = { email: 'A@Example.com ', role: 'admin_support', note: '', password: '', code: '' };

describe('inviting staff', () => {
  it('refuses a trailing dot and .com typos before anything is saved', async () => {
    expect(emailProblem('a@example.com.')).toBe('trailing_dot');
    for (const ending of ['con', 'cmo', 'ocm', 'comm', 'vom']) expect(emailProblem(`a@example.${ending}`)).toBe('typo');
    for (const good of ['a@example.com', 'a@example.co', 'a@example.com.ng', "o'brien@example.com"]) expect(emailProblem(good)).toBeNull();
    const deps = staffDeps();
    expect(await invite(deps, { ...asked, email: 'a@example.con' })).toEqual({ ok: false, code: 'typo' });
    expect(deps.create).not.toHaveBeenCalled();
  });

  it('emails a link with the token after #, where no server sees it', async () => {
    const deps = staffDeps();
    expect(await invite(deps, asked)).toMatchObject({ ok: true, sent: true });
    expect(deps.create).toHaveBeenCalledWith('a@example.com', 'admin_support', '', `h:${TOKEN}`);
    expect(deps.mail).toHaveBeenCalledWith('a@example.com', `https://admin.askalert.com/accept-invite/#token=${TOKEN}`, 48);
    expect(deps.freshCheck).not.toHaveBeenCalled();
  });

  it('asks again for the password and code before anything makes a super admin', async () => {
    const deps = staffDeps();
    const superAsk = { ...asked, role: 'admin_super' };
    expect(await invite(deps, superAsk)).toEqual({ ok: false, code: 'proof_needed' });
    expect(await resend(deps, { id: 'i', password: 'pw', code: 'abcde-fghij' })).toEqual({ ok: false, code: 'proof_needed' });
    const apply = vi.fn(async () => ({ ok: true }));
    expect(await setRole({ freshCheck: deps.freshCheck, apply }, { userId: 'u', role: 'admin_super', password: '', code: '' })).toEqual({ ok: false, code: 'proof_needed' });
    expect(apply).not.toHaveBeenCalled();
    const refused = staffDeps({ freshCheck: async () => ({ ok: false, code: 'wrong_code' }) });
    expect(await invite(refused, { ...superAsk, password: 'pw', code: '123456' })).toMatchObject({ ok: false, code: 'wrong_code' });
    expect(refused.create).not.toHaveBeenCalled();
    expect(await invite(deps, { ...superAsk, password: 'pw', code: '123456' })).toMatchObject({ ok: true });
  });

  it('masks addresses in older audit rows', () => {
    expect(maskedPayload('admin.invite', { email: 'joy@example.com' })).toEqual({ email: 'j***@example.com' });
  });
});

function acceptDeps(over: Partial<AcceptDeps> = {}, existing = false): AcceptDeps {
  return {
    hash: async (t) => `h:${t}`,
    throttle: async () => true,
    clearThrottle: vi.fn(async () => undefined),
    peek: async () => ({ email: 'a@example.com', user_id: 'u', existing }),
    claim: vi.fn(async () => undefined),
    passwordProblem: (password) => (password.length < 10 ? 'too_short' : null),
    setPassword: vi.fn(async () => true),
    signIn: async (_email, password) => (password === 'the-right-password' ? { access_token: 'a', refresh_token: 'r', userId: 'u' } : null),
    grant: vi.fn(async () => true),
    ...over,
  };
}

describe('accepting an invitation', () => {
  it('does nothing with a link that is not open', async () => {
    const closed = acceptDeps({ peek: async () => null });
    expect(await openLink(closed, TOKEN)).toEqual({ ok: false, code: 'not_open' });
    expect(await acceptLink(closed, TOKEN, 'the-right-password')).toEqual({ ok: false, code: 'not_open' });
    expect(await acceptLink(acceptDeps(), 'short', 'the-right-password')).toEqual({ ok: false, code: 'not_open' });
    expect(closed.setPassword).not.toHaveBeenCalled();
    expect(closed.grant).not.toHaveBeenCalled();
  });

  it('sets a new password, signs in and only then asks for the role', async () => {
    const deps = acceptDeps();
    expect(await acceptLink(deps, TOKEN, 'short')).toEqual({ ok: false, code: 'too_short' });
    expect(await acceptLink(deps, TOKEN, 'the-right-password')).toEqual({ ok: true, session: { access_token: 'a', refresh_token: 'r' } });
    expect(deps.claim).toHaveBeenCalled();
    expect(deps.grant).toHaveBeenCalledWith('u', `h:${TOKEN}`);
  });

  it('never replaces an existing password, and gives nothing when the database refuses the role', async () => {
    const deps = acceptDeps({}, true);
    expect(await acceptLink(deps, TOKEN, 'a-guess-at-it')).toEqual({ ok: false, code: 'wrong_password' });
    expect(deps.setPassword).not.toHaveBeenCalled();
    expect(await acceptLink(acceptDeps({ grant: async () => false }, true), TOKEN, 'the-right-password')).toEqual({ ok: false, code: 'not_open' });
  });
});
