import { describe, expect, it, vi } from 'vitest';
import { resetByWhatsApp, type WaClaim, type WaResetDeps } from '../../../../../supabase/functions/_shared/wa-login';

const input = { attempt: 'a', password: 'correct-horse-battery-staple', code: '' };

function make(over: Partial<WaResetDeps> = {}, claim: WaClaim = { status: 'allowed', user_id: 'u1', purpose: 'recovery' }): WaResetDeps {
  return {
    hash: async (value) => value,
    newCode: () => '123456',
    newAttempt: () => 'a',
    start: async () => 'ok',
    claim: vi.fn(async () => claim),
    owner: async () => ({}),
    factor: async () => null,
    secondFactor: async (_id, _factor, code) => (code === '654321' ? { ok: true } : { ok: false, code: 'wrong_code' }),
    setPassword: vi.fn(async () => true),
    done: vi.fn(async () => {}),
    mail: vi.fn(async () => {}),
    ...over,
  };
}

describe('password reset by WhatsApp', () => {
  it('sets the password, ends everything and emails', async () => {
    const deps = make();
    expect(await resetByWhatsApp(deps, input)).toEqual({ ok: true });
    expect(deps.done).toHaveBeenCalledWith('u1');
    expect(deps.mail).toHaveBeenCalledWith('u1');
  });

  it('needs the authenticator or a recovery code where two-factor is on, without spending the attempt', async () => {
    const deps = make({ factor: async () => 'f' });
    expect(await resetByWhatsApp(deps, input)).toEqual({ ok: false, code: 'second_step_required' });
    expect(await resetByWhatsApp(deps, { ...input, code: '000000' })).toEqual({ ok: false, code: 'wrong_code' });
    expect(deps.setPassword).not.toHaveBeenCalled();
    expect(vi.mocked(deps.claim).mock.calls.some(([, take]) => take)).toBe(false);
    expect(await resetByWhatsApp(deps, { ...input, code: '654321' })).toEqual({ ok: true });
  });

  it('does nothing without a yes, or with a sign-in attempt', async () => {
    for (const claim of [{ status: 'asked' } as const, { status: 'allowed', user_id: 'u1', purpose: 'signin' } as const]) {
      const deps = make({}, claim);
      expect((await resetByWhatsApp(deps, input)).ok).toBe(false);
      expect(deps.setPassword).not.toHaveBeenCalled();
    }
  });
});
