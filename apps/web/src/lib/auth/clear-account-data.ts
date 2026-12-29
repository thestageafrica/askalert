/**
 * Removes what this browser keeps about the account when the person signs out or another account takes over: runtime caches
 * and the drafts and copies in storage. It stays quiet about failures; signing out must not depend on it.
 *
 * Kept on purpose: the push device id, dismissed prompts, the catalog copy and the sign-in attempt count.
 */
import { forgetDraft } from '../app/request-draft';
import { clearRuntimeCaches } from '../sw/cache-policy';

const ACCOUNT_PREFIXES = ['askalert.mock', 'askalert.vendor.', 'askalert.buyer-request.', 'askalert.unmet-demand.'];

export type AccountStores = { caches?: CacheStorage; local?: Storage; session?: Storage };

function browserStores(): AccountStores {
  const read = <T>(get: () => T): T | undefined => {
    try {
      return get();
    } catch {
      return undefined;
    }
  };
  return { caches: read(() => window.caches), local: read(() => window.localStorage), session: read(() => window.sessionStorage) };
}

function clearStorage(storage: Storage | undefined): void {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && ACCOUNT_PREFIXES.some((prefix) => key.startsWith(prefix))) keys.push(key);
    }
    keys.forEach((key) => storage.removeItem(key));
  } catch {
    // Blocked storage holds nothing to clear.
  }
}

export async function clearAccountData(stores: AccountStores = browserStores()): Promise<void> {
  forgetDraft();
  clearStorage(stores.local);
  clearStorage(stores.session);
  try {
    if (stores.caches) await clearRuntimeCaches(stores.caches);
  } catch {
    // The worker deletes unknown caches again on its next activation.
  }
}
