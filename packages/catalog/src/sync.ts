import {
  getActiveGeoVersion,
  parsePublishedGeo,
  setActiveGeo,
  type ActiveGeo,
} from '@askalert/geo';
import {
  getActiveCatalogVersion,
  parsePublishedCatalog,
  setActiveCatalog,
  type PublishedCatalog,
} from './active-catalog';

/** The only part of a Supabase client the sync needs. */
export type CatalogRpcClient = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

/** The only part of localStorage the sync needs. */
export type CatalogStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

export type CatalogSurface = 'web' | 'app' | 'vendor' | 'whatsapp' | 'matching';

/** Where the data a surface is showing came from. */
export type CatalogSource = 'remote' | 'cache' | 'seed';

export const CATALOG_CACHE_KEY = 'askalert.catalog.published.v1';
export const GEO_CACHE_KEY = 'askalert.geo.published.v1';

export type CatalogSyncStatus = {
  catalogVersion: number;
  geoVersion: number;
  catalogSource: CatalogSource;
  geoSource: CatalogSource;
};

export type CatalogSyncResult = CatalogSyncStatus & {
  /** True when a newer catalog or geography was applied during this call. */
  changed: boolean;
  /** True when the version check failed, so the last good copy is still in use. */
  offline: boolean;
};

let catalogSource: CatalogSource = 'seed';
let geoSource: CatalogSource = 'seed';

export function getCatalogSyncStatus(): CatalogSyncStatus {
  return {
    catalogVersion: getActiveCatalogVersion(),
    geoVersion: getActiveGeoVersion(),
    catalogSource,
    geoSource,
  };
}

function readCache(storage: CatalogStorage | null, key: string): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeCache(storage: CatalogStorage | null, key: string, payload: unknown): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(payload));
  } catch {
    // A full or blocked store only costs us the offline copy.
  }
}

/**
 * Applies the last good copy from the device, when nothing newer is active yet.
 * Call this first so a surface still works offline.
 */
export function applyCachedCatalog(storage: CatalogStorage | null): boolean {
  let applied = false;
  if (getActiveCatalogVersion() === 0) {
    const parsed = parsePublishedCatalog(readCache(storage, CATALOG_CACHE_KEY));
    if (parsed) {
      setActiveCatalog({ version: parsed.version, seeds: parsed.seeds });
      catalogSource = 'cache';
      applied = true;
    }
  }
  if (getActiveGeoVersion() === 0) {
    const parsed = parsePublishedGeo(readCache(storage, GEO_CACHE_KEY));
    if (parsed) {
      setActiveGeo(toActiveGeo(parsed));
      geoSource = 'cache';
      applied = true;
    }
  }
  return applied;
}

function toActiveGeo(parsed: ActiveGeo): ActiveGeo {
  return {
    version: parsed.version,
    nodes: parsed.nodes,
    redirects: parsed.redirects,
    categoryActivation: parsed.categoryActivation,
  };
}

type DomainOutcome = { changed: boolean; offline: boolean };

async function syncCatalogDomain(
  client: CatalogRpcClient,
  storage: CatalogStorage | null,
): Promise<DomainOutcome> {
  const versionResult = await client.rpc('catalog_published_version');
  if (versionResult.error || typeof versionResult.data !== 'number') {
    return { changed: false, offline: true };
  }
  const latest = versionResult.data;
  if (latest <= 0 || latest === getActiveCatalogVersion()) {
    return { changed: false, offline: false };
  }
  const snapshot = await client.rpc('catalog_get_published');
  if (snapshot.error) return { changed: false, offline: true };
  const parsed: PublishedCatalog | null = parsePublishedCatalog(snapshot.data);
  if (!parsed) return { changed: false, offline: false };
  setActiveCatalog({ version: parsed.version, seeds: parsed.seeds });
  catalogSource = 'remote';
  writeCache(storage, CATALOG_CACHE_KEY, snapshot.data);
  return { changed: true, offline: false };
}

async function syncGeoDomain(
  client: CatalogRpcClient,
  storage: CatalogStorage | null,
): Promise<DomainOutcome> {
  const versionResult = await client.rpc('geo_published_version');
  if (versionResult.error || typeof versionResult.data !== 'number') {
    return { changed: false, offline: true };
  }
  const latest = versionResult.data;
  if (latest <= 0 || latest === getActiveGeoVersion()) {
    return { changed: false, offline: false };
  }
  const snapshot = await client.rpc('geo_get_published');
  if (snapshot.error) return { changed: false, offline: true };
  const parsed = parsePublishedGeo(snapshot.data);
  if (!parsed) return { changed: false, offline: false };
  setActiveGeo(toActiveGeo(parsed));
  geoSource = 'remote';
  writeCache(storage, GEO_CACHE_KEY, snapshot.data);
  return { changed: true, offline: false };
}

/**
 * Brings this surface up to the newest published catalog and geography.
 * It checks the version first and only downloads when the version moved. If Supabase cannot
 * be reached, the last good copy (device cache, then the built-in seed) stays in use.
 * Never throws.
 */
export async function syncPublishedCatalog(
  client: CatalogRpcClient,
  options: { storage?: CatalogStorage | null; surface?: CatalogSurface } = {},
): Promise<CatalogSyncResult> {
  const storage = options.storage ?? null;
  applyCachedCatalog(storage);

  let catalog: DomainOutcome = { changed: false, offline: true };
  let geo: DomainOutcome = { changed: false, offline: true };
  try {
    [catalog, geo] = await Promise.all([
      syncCatalogDomain(client, storage),
      syncGeoDomain(client, storage),
    ]);
  } catch {
    // Network errors leave the current copy in place.
  }

  if (options.surface) {
    try {
      await client.rpc('report_catalog_surface', {
        p_surface: options.surface,
        p_catalog_version: getActiveCatalogVersion(),
        p_geo_version: getActiveGeoVersion(),
      });
    } catch {
      // Reporting is best effort.
    }
  }

  return {
    ...getCatalogSyncStatus(),
    changed: catalog.changed || geo.changed,
    offline: catalog.offline || geo.offline,
  };
}

/** Test helper: forget where the data came from. */
export function resetCatalogSyncForTests(): void {
  catalogSource = 'seed';
  geoSource = 'seed';
  setActiveCatalog(null);
  setActiveGeo(null);
}
