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
  // The payment page is one page: nothing under it, and only its own parameters.
  if (resolved.pathname.startsWith('/checkout/')) return resolved.pathname === '/checkout/' ? checkoutReturnPath(raw) : fallback;
  return raw;
}

/**
 * The only query a return to the payment page keeps: which payment (id, or the older name payment) and the two values the
 * payment provider adds that the page reads (status, tx_ref). The page never believes status: it asks the server.
 */
export const CHECKOUT_RETURN_PARAMS = ['id', 'payment', 'status', 'tx_ref'] as const;

function checkoutReturnPath(raw: string): string {
  const query = (raw.split('#')[0] ?? '').split('?').slice(1).join('?');
  const kept = query.split('&').filter((pair) => {
    const name = new URLSearchParams(pair).keys().next().value;
    return (CHECKOUT_RETURN_PARAMS as readonly string[]).includes(name ?? '');
  });
  return kept.length ? `/checkout/?${kept.join('&')}` : '/checkout/';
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
