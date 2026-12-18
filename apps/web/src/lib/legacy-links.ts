import { normalizeWebPath } from '@askalert/core';

/**
 * Links already sent (email, WhatsApp, push) may use a shape the static export does not serve, such as
 * /app/request/<uuid>. The 404 page asks this where to send the visitor. Returns null when the link is not one we repair,
 * or when it is already in the right shape (no loop).
 */
export function legacyRedirectTarget(pathname: string, search: string): string | null {
  const current = `${pathname}${search}`;
  const target = normalizeWebPath(current);
  if (!target) return null;
  const withSlash = (value: string) => (value.endsWith('/') ? value : `${value}/`);
  const [targetPath = '', targetQuery = ''] = target.split('?');
  const same = withSlash(pathname) === withSlash(targetPath) && search.replace(/^\?/, '') === targetQuery;
  return same ? null : target;
}
