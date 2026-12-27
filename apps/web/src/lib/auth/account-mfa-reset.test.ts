import { describe, expect, it, vi } from 'vitest';
import { applyDueReset, requestReset, type ResetDeps } from '../../../../../supabase/functions/_shared/account-mfa-reset';
import { staffStepOk } from '../../../../../supabase/functions/_shared/second-step';

const account = '11111111-1111-4111-8111-111111111111';

function make(overrides: Partial<ResetDeps> = {}): ResetDeps {
  return {
    request: vi.fn(async () => ({ ok: true, id: 'r', kind: 'user', email: 'a@example.com' })),
    skip: async () => ({ ok: true }),
    takeDue: async () => false,
    removeFactors: vi.fn(async () => true),
    mail: vi.fn(async () => true),
    whatsappNotice: vi.fn(async () => {}),
    newToken: () => 'secret-token',
    hash: async (value) => `hash(${value})`,
    ...overrides,
  };
}

describe('two-factor reset by staff', () => {
  it('stores only a hash and emails the cancel link, with a WhatsApp note for a user', async () => {
    const deps = make();
    expect(await requestReset(deps, 'boss', account, 'Lost their phone', 'Matched the ID card')).toEqual({ ok: true });
    expect(deps.request).toHaveBeenCalledWith('boss', account, 'Lost their phone', 'Matched the ID card', 'hash(secret-token)');
    expect(deps.mail).toHaveBeenCalledWith('a@example.com', 'two_factor_reset_waiting', { link: 'https://www.askalert.com/auth/cancel-reset/?token=secret-token' });
    expect(deps.whatsappNotice).toHaveBeenCalledWith(account);
  });

  it('removes nothing until the database says the wait is over', async () => {
    const early = make();
    expect(await applyDueReset(early, account)).toBe(false);
    expect(early.removeFactors).not.toHaveBeenCalled();
    const due = make({ takeDue: async () => true });
    expect(await applyDueReset(due, account)).toBe(true);
    expect(due.removeFactors).toHaveBeenCalledWith(account);
  });

  it('never lets an account with no authenticator act as staff', async () => {
    const token = `x.${Buffer.from(JSON.stringify({ aal: 'aal1', session_id: 's' })).toString('base64url')}.y`;
    expect(await staffStepOk({ id: 'u', factors: [] }, token, async (_user, _session, aal) => aal === 'aal2')).toBe(false);
  });
});
