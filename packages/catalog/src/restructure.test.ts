import { describe, expect, it } from 'vitest';
import {
  buildSnapshotFromSeed,
  findCatalogSeedBySlug,
  flattenSnapshotAliases,
  listCatalogSeeds,
  listLiveCatalogSeeds,
  matchAlias,
} from './index';
import {
  applyCatalogRestructure,
  redirectArchivedCatalogMatch,
  reverseCatalogRestructure,
  type PinnedCatalogRequest,
  type VendorServiceSnapshot,
} from './restructure';

function rate(id: string, priceMinor: number, dimMin = 1, dimMax = 24) {
  return {
    id,
    dimMin,
    dimMax,
    basis: 'per_unit' as const,
    priceMinor,
    currency: 'NGN' as const,
  };
}

describe('catalog restructure', () => {
  const before: VendorServiceSnapshot[] = [
    {
      id: 'vs_hour',
      vendorId: 'vendor_ada',
      categorySlug: 'car-hire',
      serviceSlug: 'hourly-with-driver',
      typeSlugs: ['sedan'],
      status: 'active',
      rates: [rate('rate_hour', 8_000_000)],
      addons: [{ id: 'add_wait', name: 'Waiting time', priceMinor: 500_000 }],
    },
    {
      id: 'vs_day',
      vendorId: 'vendor_ada',
      categorySlug: 'car-hire',
      serviceSlug: 'daily-with-driver',
      typeSlugs: ['suv'],
      status: 'active',
      rates: [rate('rate_day', 45_000_000, 1, 1)],
      addons: [],
    },
    {
      id: 'vs_mech',
      vendorId: 'vendor_bola',
      categorySlug: 'auto-services',
      serviceSlug: 'mechanic',
      typeSlugs: ['car'],
      status: 'active',
      rates: [rate('rate_mech', 2_500_000)],
      addons: [],
    },
  ];

  const requests: PinnedCatalogRequest[] = [
    {
      id: 'req_old',
      catalogVersionId: 'version_1',
      categorySlug: 'car-hire',
      serviceSlug: 'hourly-with-driver',
    },
  ];

  it('moves car hire and mechanic services and keeps the same rates', () => {
    const result = applyCatalogRestructure({ services: before, requests });
    const ada = result.services.find(
      (service) => service.vendorId === 'vendor_ada' && service.status !== 'archived',
    );
    expect(ada?.categorySlug).toBe('auto-services');
    expect(ada?.serviceSlug).toBe('car-rental-with-driver');
    expect(ada?.rates.map((item) => item.priceMinor).sort((a, b) => a - b)).toEqual([
      8_000_000, 45_000_000,
    ]);
    expect(ada?.addons).toEqual([{ id: 'add_wait', name: 'Waiting time', priceMinor: 500_000 }]);
    expect(ada?.typeSlugs.sort()).toEqual(['sedan', 'suv']);

    const archived = result.services.filter(
      (service) => service.vendorId === 'vendor_ada' && service.status === 'archived',
    );
    expect(archived).toHaveLength(1);

    const bola = result.services.find((service) => service.id === 'vs_mech');
    expect(bola?.serviceSlug).toBe('engine-and-mechanical-repair');
    expect(bola?.typeSlugs).toEqual(['sedan']);
    expect(bola?.rates[0]?.priceMinor).toBe(2_500_000);

    expect(result.requests).toEqual(requests);
    expect(result.report.map((row) => row.vendorId).sort()).toEqual([
      'vendor_ada',
      'vendor_ada',
      'vendor_bola',
    ]);
    expect(result.report.every((row) => row.notice.includes('prices are unchanged'))).toBe(true);
  });

  it('reverses the remap for the vendors it touched', () => {
    const result = applyCatalogRestructure({ services: before, requests });
    const restored = reverseCatalogRestructure(result.services, before, result.report);
    expect(restored.filter((service) => service.vendorId === 'vendor_ada')).toEqual(
      before.filter((service) => service.vendorId === 'vendor_ada'),
    );
    expect(restored.find((service) => service.id === 'vs_mech')).toEqual(before[2]);
  });

  it('redirects archived car-hire aliases onto Auto Services', () => {
    const seeds = listCatalogSeeds();
    const redirected = redirectArchivedCatalogMatch(
      {
        categorySlug: 'car-hire',
        typeSlug: 'sedan',
        serviceSlugs: ['hourly-with-driver', 'airport-transfer'],
      },
      seeds,
    );
    expect(redirected.categorySlug).toBe('auto-services');
    expect(redirected.serviceSlugs.sort()).toEqual(['airport-transfer', 'car-rental-with-driver']);
    expect(listLiveCatalogSeeds().some((seed) => seed.category_slug === 'car-hire')).toBe(false);
  });

  it('matches plumber to the plumbing service', () => {
    const home = findCatalogSeedBySlug('home-care');
    const snapshot = buildSnapshotFromSeed(home!);
    const aliases = flattenSnapshotAliases(snapshot.aliases, 'home-care');
    const hit = matchAlias('plumber in Lekki Phase 1', aliases);
    expect(hit?.entity).toBe('service');
    expect(hit?.entityId.endsWith('plumbing') || hit?.entityId.includes('plumbing')).toBe(true);
  });
});
