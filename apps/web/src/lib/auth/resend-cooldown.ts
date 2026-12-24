const COOLDOWN_MS = 60_000;
/** Earlier versions kept the cooldown in localStorage under a key containing the email. */
const LEGACY_PREFIX = 'askalert.auth.resend.';

/** Memory only: the page that resends already loses the email on a reload. */
const until = new Map<string, number>();

export function resendCooldownRemaining(email: string, now = Date.now()): number {
  return email ? Math.max(0, (until.get(email.toLowerCase()) ?? 0) - now) : 0;
}

export function markResendSent(email: string, now = Date.now()): void {
  if (email) until.set(email.toLowerCase(), now + COOLDOWN_MS);
}

export function purgeStoredResendKeys(): void {
  try {
    const storage = window.localStorage;
    const stale: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(LEGACY_PREFIX)) stale.push(key);
    }
    stale.forEach((key) => storage.removeItem(key));
  } catch {
    // Storage can be blocked; then nothing was stored either.
  }
}

export function formatCooldown(ms: number): string {
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) {
    return `${seconds}s`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export { COOLDOWN_MS };
