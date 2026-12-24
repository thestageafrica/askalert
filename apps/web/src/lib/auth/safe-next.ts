/**
 * Where sign-in may send a person back to: a path inside this app, query string kept (detail pages are /x/detail/?id=...).
 * The entry routes a message or email can send a signed-out person to: the buyer area, the vendor area, the payment page that a
 * pay link opens (/checkout/?id=), and the claim page (/auth/claim/?token=). Anything else (another site, a protocol-relative
 * address, a backslash trick, the sign-in pages themselves) becomes the fallback.
 */
export const SIGN_IN_RETURN_PREFIXES = ['/app/', '/vendor/', '/checkout/', '/auth/claim/'] as const;

export function safeNextPath(raw: string | null | undefined, fallback = '/app/'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  if (!SIGN_IN_RETURN_PREFIXES.some((prefix) => raw.startsWith(prefix))) return fallback;
  if (raw.includes('\\') || raw.startsWith('//') || /[\u0000-\u001f]/.test(raw)) return fallback;
  // The browser resolves ".." before it navigates, so check where the path really ends up.
  const resolved = new URL(raw, 'https://app.invalid');
  if (resolved.origin !== 'https://app.invalid') return fallback;
  if (!SIGN_IN_RETURN_PREFIXES.some((prefix) => resolved.pathname.startsWith(prefix))) return fallback;
  return raw;
}

/** Adds ?next= when there is an accepted place to return to; anything else is left off. */
export function withNext(path: string, next: string | null | undefined): string {
  const safe = safeNextPath(next);
  return safe === '/app/' ? path : `${path}?next=${encodeURIComponent(safe)}`;
}

/** The callback's next, already decoded once by URLSearchParams. A value still encoded is decoded once more. */
export function callbackNextPath(raw: string | null): string {
  if (!raw) return '/app/';
  if (raw.startsWith('/')) return safeNextPath(raw);
  try {
    return safeNextPath(decodeURIComponent(raw));
  } catch {
    return '/app/';
  }
}
