/**
 * Keeps this device registered for push without ever asking for permission.
 *
 * Runs on app start, after sign-in and when the service worker says the browser changed the subscription. It acts only when
 * the browser permission is already granted and the person's own push switch is on. If the browser has no subscription, or the
 * account has no saved row for this browser's subscription, it subscribes and saves quietly. If permission is not granted
 * nothing happens here: the existing Turn on card stays as it is.
 *
 * Pure: the browser and the database are passed in, so every branch is tested. Nothing here logs, and no endpoint or key is
 * returned, stored or compared anywhere but in memory.
 */
export type PushSyncDeps = {
  /** The browser's permission, read without prompting. */
  permission: () => 'granted' | 'denied' | 'default' | 'unsupported';
  /** The person's own push switch (either mode); false when it cannot be read, so nothing is done on a guess. */
  prefOn: () => Promise<boolean>;
  /** This browser's current subscription endpoint, or null. */
  currentEndpoint: () => Promise<string | null>;
  /** The endpoints saved for this account, or null when they could not be read. */
  savedEndpoints: () => Promise<string[] | null>;
  /** Subscribes if the browser has no subscription, then saves it for this account. True when saved. */
  registerThisDevice: () => Promise<boolean>;
};

export type PushSyncResult =
  | 'skipped_no_permission'
  | 'skipped_pref_off'
  | 'unknown'
  | 'already_registered'
  | 'registered'
  | 'failed';

let inFlight: Promise<PushSyncResult> | null = null;

export function syncPushRegistration(deps: PushSyncDeps): Promise<PushSyncResult> {
  // One check at a time: sign-in and app start can fire together.
  if (inFlight) return inFlight;
  inFlight = run(deps).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function run(deps: PushSyncDeps): Promise<PushSyncResult> {
  try {
    if (deps.permission() !== 'granted') return 'skipped_no_permission';
    if (!(await deps.prefOn())) return 'skipped_pref_off';
    const saved = await deps.savedEndpoints();
    if (saved === null) return 'unknown';
    const current = await deps.currentEndpoint();
    if (current !== null && saved.includes(current)) return 'already_registered';
    return (await deps.registerThisDevice()) ? 'registered' : 'failed';
  } catch {
    return 'failed';
  }
}
