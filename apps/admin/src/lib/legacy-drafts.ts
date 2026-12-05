/**
 * The only file that reads the browser drafts saved before Prompt 80. The catalog and geography
 * editors call these once, from their "Import drafts from this browser" buttons, and then clear
 * the copy. Nothing else in the admin reads or writes these keys.
 */

const LEGACY_CATALOG_KEY = 'askalert.admin.catalog.draft.v2';
const LEGACY_GEO_KEY = 'askalert.admin.geo.draft.v1';

function readList(key: string, field: string): unknown[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const list = (JSON.parse(raw) as Record<string, unknown>)[field];
    return Array.isArray(list) && list.length > 0 ? list : null;
  } catch {
    return null;
  }
}

function clear(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Nothing to clear if the browser blocks storage.
  }
}

export function readLegacyCatalogCategories(): unknown[] | null {
  return readList(LEGACY_CATALOG_KEY, 'working');
}

export function clearLegacyCatalogCategories(): void {
  clear(LEGACY_CATALOG_KEY);
}

export function readLegacyGeoNodes(): unknown[] | null {
  return readList(LEGACY_GEO_KEY, 'working');
}

export function clearLegacyGeoNodes(): void {
  clear(LEGACY_GEO_KEY);
}
