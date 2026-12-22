import { describe, expect, it, vi } from 'vitest';
import { syncPushRegistration, type PushSyncDeps } from './push-sync';

function deps(over: Partial<PushSyncDeps> = {}): PushSyncDeps & { register: ReturnType<typeof vi.fn> } {
  const register = vi.fn(async () => true);
  return {
    permission: () => 'granted',
    prefOn: async () => true,
    currentEndpoint: async () => 'endpoint-a',
    savedEndpoints: async () => ['endpoint-a'],
    registerThisDevice: register,
    register,
    ...over,
  };
}

describe('syncPushRegistration', () => {
  it('does nothing and never prompts when permission is not granted', async () => {
    for (const permission of ['default', 'denied', 'unsupported'] as const) {
      const d = deps({ permission: () => permission });
      expect(await syncPushRegistration(d)).toBe('skipped_no_permission');
      expect(d.register).not.toHaveBeenCalled();
    }
  });

  it('does nothing when the person switched push off', async () => {
    const d = deps({ prefOn: async () => false });
    expect(await syncPushRegistration(d)).toBe('skipped_pref_off');
    expect(d.register).not.toHaveBeenCalled();
  });

  it('leaves a registered device alone', async () => {
    const d = deps();
    expect(await syncPushRegistration(d)).toBe('already_registered');
    expect(d.register).not.toHaveBeenCalled();
  });

  it('registers when the account has no row (after sign-out and sign-in)', async () => {
    const d = deps({ savedEndpoints: async () => [] });
    expect(await syncPushRegistration(d)).toBe('registered');
    expect(d.register).toHaveBeenCalledTimes(1);
  });

  it('registers when another account took the device (the row is for a different endpoint or none)', async () => {
    const d = deps({ savedEndpoints: async () => ['endpoint-other'] });
    expect(await syncPushRegistration(d)).toBe('registered');
  });

  it('registers when the browser has no subscription at all (rotated or cleared)', async () => {
    const d = deps({ currentEndpoint: async () => null, savedEndpoints: async () => ['endpoint-a'] });
    expect(await syncPushRegistration(d)).toBe('registered');
  });

  it('does nothing on a guess when the saved rows cannot be read', async () => {
    const d = deps({ savedEndpoints: async () => null });
    expect(await syncPushRegistration(d)).toBe('unknown');
    expect(d.register).not.toHaveBeenCalled();
  });

  it('reports a failed save and never throws', async () => {
    expect(await syncPushRegistration(deps({ savedEndpoints: async () => [], registerThisDevice: async () => false }))).toBe('failed');
    expect(await syncPushRegistration(deps({ prefOn: async () => { throw new Error('x'); } }))).toBe('failed');
  });

  it('runs one check at a time when app start and sign-in fire together', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const d = deps({ savedEndpoints: async () => { await gate; return []; } });
    const a = syncPushRegistration(d);
    const b = syncPushRegistration(d);
    release();
    expect(await a).toBe('registered');
    expect(await b).toBe('registered');
    expect(d.register).toHaveBeenCalledTimes(1);
  });
});
