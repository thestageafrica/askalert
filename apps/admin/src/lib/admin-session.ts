export const ADMIN_IDLE_MS = 30 * 60 * 1000;
export const ADMIN_IDLE_STORAGE_KEY = 'askalert.admin.lastActivity';
export const ADMIN_SIGNIN_ATTEMPTS_KEY = 'askalert.admin.signin.attempts';

const DEVICE_KEY = 'askalert.admin.device';
/** A random number for this browser, so a sign-in from a new one is noticed. It says nothing about the person. */
export function adminDeviceId(): string {
  try {
    const known = window.localStorage.getItem(DEVICE_KEY);
    if (known) return known;
    const made = crypto.randomUUID();
    window.localStorage.setItem(DEVICE_KEY, made);
    return made;
  } catch {
    return '';
  }
}

export function touchAdminActivity(now = Date.now()) {
  if (typeof window === 'undefined') {
    return;
  }
  window.localStorage.setItem(ADMIN_IDLE_STORAGE_KEY, String(now));
}

export function readAdminLastActivity(): number {
  if (typeof window === 'undefined') {
    return Date.now();
  }
  const raw = window.localStorage.getItem(ADMIN_IDLE_STORAGE_KEY);
  const value = raw ? Number(raw) : NaN;
  return Number.isFinite(value) ? value : Date.now();
}

export function isAdminIdle(now = Date.now(), idleMs = ADMIN_IDLE_MS): boolean {
  return now - readAdminLastActivity() > idleMs;
}
