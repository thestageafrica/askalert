import { describe, expect, it, vi } from 'vitest';
import { INVITE_KEY, claimInvite, keptInvite, rememberInvite } from './vendor-invite';

const memory = () => {
  const rows = new Map<string, string>();
  return { getItem: (k: string) => rows.get(k) ?? null, setItem: (k: string, v: string) => void rows.set(k, v), removeItem: (k: string) => void rows.delete(k) };
};
const NOW = Date.now();

describe('vendor invite links', () => {
  it('keeps the first link for 60 days, then takes a new one', () => {
    const store = memory();
    expect(rememberInvite('abcdefghjk', NOW - 59 * 86_400_000, store)).toBe(true);
    rememberInvite('ZZZZZZZZZZ', NOW, store);
    expect(keptInvite(NOW, store)?.code).toBe('ABCDEFGHJK');
    rememberInvite('ZZZZZZZZZZ', NOW + 2 * 86_400_000, store);
    expect(keptInvite(NOW + 2 * 86_400_000, store)?.code).toBe('ZZZZZZZZZZ');
    expect(rememberInvite('not a code', NOW, store)).toBe(false);
  });

  it('keeps the link until there is a profile, and forgets it when the server has decided', async () => {
    const store = memory();
    rememberInvite('ABCDEFGHJK', NOW, store);
    const rpc = vi.fn().mockResolvedValueOnce({ data: { ok: false, reason: 'no_profile' }, error: null }).mockResolvedValueOnce({ data: null, error: {} }).mockResolvedValueOnce({ data: { ok: true, kept: false }, error: null });
    await claimInvite({ rpc }, store);
    await claimInvite({ rpc }, store);
    expect(store.getItem(INVITE_KEY)).not.toBeNull();
    await claimInvite({ rpc }, store);
    expect(store.getItem(INVITE_KEY)).toBeNull();
    await claimInvite({ rpc }, store);
    expect(rpc).toHaveBeenCalledTimes(3);
  });
});
