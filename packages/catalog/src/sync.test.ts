import { listBuiltInGeoNodes, getActiveGeoVersion } from '@askalert/geo';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getActiveCatalogVersion } from './active-catalog';
import type { CatalogCategorySeed } from './schemas';
import { findCatalogSeedBySlug, listBuiltInCatalogSeeds } from './seeds/index';
import {
  CATALOG_CACHE_KEY,
  GEO_CACHE_KEY,
  getCatalogSyncStatus,
  resetCatalogSyncForTests,
  syncPublishedCatalog,
  type CatalogRpcClient,
  type CatalogStorage,
} from './sync';

type Call = { fn: string; args?: Record<string, unknown> };

function renamedTutors(name: string): CatalogCategorySeed {
  const base = listBuiltInCatalogSeeds().find((seed) => seed.category_slug === 'tutors');
  if (!base) throw new Error('tutors seed missing');
  return { ...base, category_name: name };
}

function catalogPayload(version: number, name: string) {
  return { version, published_at: '2026-12-04T10:00:00Z', categories: [renamedTutors(name)] };
}

function geoPayload(version: number) {
  return {
    version,
    published_at: '2026-12-04T10:00:00Z',
    nodes: listBuiltInGeoNodes(),
    redirects: [],
    category_activation: {},
  };
}

function fakeClient(state: {
  catalogVersion: number;
  catalogName: string;
  geoVersion: number;
  offline?: boolean;
  badCatalog?: boolean;
}) {
  const calls: Call[] = [];
  const client: CatalogRpcClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      if (state.offline && fn !== 'report_catalog_surface') {
        return { data: null, error: { message: 'network down' } };
      }
      switch (fn) {
        case 'catalog_published_version':
          return { data: state.catalogVersion, error: null };
        case 'catalog_get_published':
          return {
            data: state.badCatalog
              ? { version: state.catalogVersion, published_at: null, categories: [{ nonsense: true }] }
              : catalogPayload(state.catalogVersion, state.catalogName),
            error: null,
          };
        case 'geo_published_version':
          return { data: state.geoVersion, error: null };
        case 'geo_get_published':
          return { data: geoPayload(state.geoVersion), error: null };
        default:
          return { data: null, error: null };
      }
    },
  };
  return { client, calls };
}

function memoryStorage(): CatalogStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

beforeEach(() => resetCatalogSyncForTests());
afterEach(() => resetCatalogSyncForTests());

describe('syncPublishedCatalog', () => {
  it('downloads a newer catalog and geography, applies them and caches them', async () => {
    const storage = memoryStorage();
    const { client } = fakeClient({ catalogVersion: 4, catalogName: 'Lesson teachers', geoVersion: 2 });

    const result = await syncPublishedCatalog(client, { storage, surface: 'web' });

    expect(result.changed).toBe(true);
    expect(result.offline).toBe(false);
    expect(result.catalogVersion).toBe(4);
    expect(result.geoVersion).toBe(2);
    expect(result.catalogSource).toBe('remote');
    expect(findCatalogSeedBySlug('tutors')?.category_name).toBe('Lesson teachers');
    expect(storage.data.has(CATALOG_CACHE_KEY)).toBe(true);
    expect(storage.data.has(GEO_CACHE_KEY)).toBe(true);
  });

  it('checks the version first and skips the download when nothing moved', async () => {
    const storage = memoryStorage();
    const { client, calls } = fakeClient({ catalogVersion: 4, catalogName: 'Lesson teachers', geoVersion: 2 });
    await syncPublishedCatalog(client, { storage });
    calls.length = 0;

    const again = await syncPublishedCatalog(client, { storage });

    expect(again.changed).toBe(false);
    expect(calls.map((call) => call.fn).sort()).toEqual(['catalog_published_version', 'geo_published_version']);
  });

  it('picks up a new version, so a renamed service reaches the surface', async () => {
    const state = { catalogVersion: 4, catalogName: 'Lesson teachers', geoVersion: 2 };
    const { client } = fakeClient(state);
    await syncPublishedCatalog(client);

    state.catalogVersion = 5;
    state.catalogName = 'Home tutors';
    const next = await syncPublishedCatalog(client);

    expect(next.changed).toBe(true);
    expect(getActiveCatalogVersion()).toBe(5);
    expect(findCatalogSeedBySlug('tutors')?.category_name).toBe('Home tutors');
  });

  it('falls back to the device copy when the server cannot be reached', async () => {
    const storage = memoryStorage();
    const online = fakeClient({ catalogVersion: 4, catalogName: 'Lesson teachers', geoVersion: 2 });
    await syncPublishedCatalog(online.client, { storage });
    resetCatalogSyncForTests();

    const offline = fakeClient({ catalogVersion: 4, catalogName: 'x', geoVersion: 2, offline: true });
    const result = await syncPublishedCatalog(offline.client, { storage });

    expect(result.offline).toBe(true);
    expect(result.catalogSource).toBe('cache');
    expect(result.catalogVersion).toBe(4);
    expect(findCatalogSeedBySlug('tutors')?.category_name).toBe('Lesson teachers');
  });

  it('falls back to the built-in seed when there is no cache and no server', async () => {
    const { client } = fakeClient({ catalogVersion: 4, catalogName: 'x', geoVersion: 2, offline: true });

    const result = await syncPublishedCatalog(client, { storage: memoryStorage() });

    expect(result.offline).toBe(true);
    expect(result.catalogVersion).toBe(0);
    expect(result.geoVersion).toBe(0);
    expect(result.catalogSource).toBe('seed');
    expect(findCatalogSeedBySlug('tutors')).toBeDefined();
  });

  it('never throws when the client itself fails', async () => {
    const client: CatalogRpcClient = {
      rpc: async () => {
        throw new Error('boom');
      },
    };
    const result = await syncPublishedCatalog(client, { surface: 'app' });
    expect(result.offline).toBe(true);
    expect(result.catalogVersion).toBe(0);
  });

  it('rejects an invalid snapshot and keeps the last good one', async () => {
    const state = { catalogVersion: 4, catalogName: 'Lesson teachers', geoVersion: 2, badCatalog: false };
    const { client } = fakeClient(state);
    await syncPublishedCatalog(client);

    state.catalogVersion = 5;
    state.badCatalog = true;
    const next = await syncPublishedCatalog(client);

    expect(next.changed).toBe(false);
    expect(getActiveCatalogVersion()).toBe(4);
    expect(findCatalogSeedBySlug('tutors')?.category_name).toBe('Lesson teachers');
  });

  it('reports the versions this surface is showing', async () => {
    const { client, calls } = fakeClient({ catalogVersion: 4, catalogName: 'Lesson teachers', geoVersion: 2 });

    await syncPublishedCatalog(client, { surface: 'vendor' });

    const report = calls.find((call) => call.fn === 'report_catalog_surface');
    expect(report?.args).toEqual({ p_surface: 'vendor', p_catalog_version: 4, p_geo_version: 2 });
    expect(getCatalogSyncStatus().geoVersion).toBe(getActiveGeoVersion());
  });

  it('does not report when no surface is named', async () => {
    const { client, calls } = fakeClient({ catalogVersion: 4, catalogName: 'Lesson teachers', geoVersion: 2 });
    await syncPublishedCatalog(client);
    expect(calls.some((call) => call.fn === 'report_catalog_surface')).toBe(false);
  });

  it('treats version 0 (nothing published) as the built-in seed', async () => {
    const { client, calls } = fakeClient({ catalogVersion: 0, catalogName: 'x', geoVersion: 0 });

    const result = await syncPublishedCatalog(client);

    expect(result.changed).toBe(false);
    expect(result.catalogVersion).toBe(0);
    expect(calls.some((call) => call.fn === 'catalog_get_published')).toBe(false);
  });
});
