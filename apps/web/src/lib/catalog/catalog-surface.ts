import type { CatalogSurface } from '@askalert/catalog';

/** Which part of the web app a path belongs to. Used when we tell admin what version we show. */
export function surfaceForPath(pathname: string | null): CatalogSurface {
  const path = pathname ?? '/';
  if (path === '/app' || path.startsWith('/app/')) return 'app';
  if (path === '/vendor' || path.startsWith('/vendor/')) return 'vendor';
  return 'web';
}
