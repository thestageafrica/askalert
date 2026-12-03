export const SIGNED_URL_TTL_SECONDS = 300;

export function signedUrlExpiresAt(issuedAtMs: number, ttlSeconds = SIGNED_URL_TTL_SECONDS): number {
  return issuedAtMs + ttlSeconds * 1000;
}

/** True while now is strictly before the expiry instant. */
export function isSignedUrlFresh(
  issuedAtMs: number,
  nowMs: number,
  ttlSeconds = SIGNED_URL_TTL_SECONDS,
): boolean {
  if (!Number.isFinite(issuedAtMs) || !Number.isFinite(nowMs)) return false;
  return nowMs < signedUrlExpiresAt(issuedAtMs, ttlSeconds);
}

const VIEW_ROLES = new Set([
  'admin_super',
  'admin_operations',
  'admin_support',
  'admin_readonly',
  'super_admin',
  'operations',
  'support',
  'read_only',
]);

export function canViewMessageMedia(role: string | null | undefined): boolean {
  if (!role) return false;
  return VIEW_ROLES.has(role);
}
