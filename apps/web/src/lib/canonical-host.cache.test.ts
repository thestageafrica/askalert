import { describe, expect, it, vi } from 'vitest';
import { canonicalGuardScript } from './canonical-host';

describe('leaving the other host', () => {
  it('deletes that origin caches, since its worker is being removed', async () => {
    const deleted: string[] = [];
    const replace = vi.fn();
    const location = { hostname: 'askalert.com', href: 'https://askalert.com/app/', replace };
    const caches = { keys: async () => ['cross-origin', 'others'], delete: async (name: string) => (deleted.push(name), true) };
    const indexedDB = { deleteDatabase: vi.fn() };
    const navigator = { serviceWorker: { getRegistrations: async () => [] } };
    new Function('location', 'navigator', 'caches', 'indexedDB', 'window', canonicalGuardScript('https://www.askalert.com'))(
      location, navigator, caches, indexedDB, { caches, indexedDB },
    );
    await vi.waitFor(() => expect(replace).toHaveBeenCalled());
    expect(deleted).toEqual(['cross-origin', 'others']);
    expect(indexedDB.deleteDatabase).toHaveBeenCalledWith('serwist-expiration');
  });
});
