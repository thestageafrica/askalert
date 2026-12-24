import { describe, expect, it } from 'vitest';
import { clearAccountData } from './clear-account-data';

function storage(keys: string[]) {
  const data = new Map(keys.map((key) => [key, 'x']));
  return {
    data,
    api: {
      get length() {
        return data.size;
      },
      key: (index: number) => [...data.keys()][index] ?? null,
      removeItem: (key: string) => void data.delete(key),
    } as unknown as Storage,
  };
}

describe('sign-out clears what held account data', () => {
  it('drafts and account copies go; device id, preferences and the sign-in attempt count stay', async () => {
    const keep = ['askalert.device_id', 'askalert.auth.signin.attempts', 'askalert.pwa.dismissed', 'catalog'];
    const local = storage(['askalert.vendor.v2', 'askalert.vendor.v1', ...keep]);
    const session = storage(['askalert.mock.v1', 'askalert.mock.vendor.v1', 'askalert.buyer-request.draft.v1:events', 'askalert.unmet-demand.v1', 'askalert.vendor.demo.desk.v1']);
    await clearAccountData({ local: local.api, session: session.api });
    expect([...local.data.keys()]).toEqual(keep);
    expect([...session.data.keys()]).toEqual([]);
  });

  it('runtime caches go too, and blocked storage never breaks signing out', async () => {
    const deleted: string[] = [];
    const caches = {
      keys: async () => ['askalert-v2-pages', 'askalert-v2-static', 'serwist-precache-v2-x', 'cross-origin'],
      delete: async (name: string) => (deleted.push(name), true),
    } as unknown as CacheStorage;
    const broken = { get length(): number { throw new Error('blocked'); } } as unknown as Storage;
    await clearAccountData({ caches, local: broken, session: broken });
    expect(deleted).toEqual(['askalert-v2-pages', 'cross-origin']);
  });
});
