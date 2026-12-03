import type { CatalogCategorySeed } from './schemas';

export type CatalogServiceRemap = {
  fromCategorySlug: string;
  fromServiceSlug: string;
  toCategorySlug: string;
  toServiceSlug: string;
};

/**
 * Old car-hire services and the previous auto-services slugs.
 * Rates stay on the vendor row. Nothing is deleted.
 */
export const CATALOG_SERVICE_REMAP: readonly CatalogServiceRemap[] = [
  {
    fromCategorySlug: 'car-hire',
    fromServiceSlug: 'hourly-with-driver',
    toCategorySlug: 'auto-services',
    toServiceSlug: 'car-rental-with-driver',
  },
  {
    fromCategorySlug: 'car-hire',
    fromServiceSlug: 'daily-with-driver',
    toCategorySlug: 'auto-services',
    toServiceSlug: 'car-rental-with-driver',
  },
  {
    fromCategorySlug: 'car-hire',
    fromServiceSlug: 'airport-transfer',
    toCategorySlug: 'auto-services',
    toServiceSlug: 'airport-transfer',
  },
  {
    fromCategorySlug: 'car-hire',
    fromServiceSlug: 'wedding-car',
    toCategorySlug: 'auto-services',
    toServiceSlug: 'car-rental-with-driver',
  },
  {
    fromCategorySlug: 'car-hire-with-driver',
    fromServiceSlug: 'hourly-with-driver',
    toCategorySlug: 'auto-services',
    toServiceSlug: 'car-rental-with-driver',
  },
  {
    fromCategorySlug: 'car-hire-with-driver',
    fromServiceSlug: 'daily-with-driver',
    toCategorySlug: 'auto-services',
    toServiceSlug: 'car-rental-with-driver',
  },
  {
    fromCategorySlug: 'car-hire-with-driver',
    fromServiceSlug: 'airport-transfer',
    toCategorySlug: 'auto-services',
    toServiceSlug: 'airport-transfer',
  },
  {
    fromCategorySlug: 'car-hire-with-driver',
    fromServiceSlug: 'wedding-car',
    toCategorySlug: 'auto-services',
    toServiceSlug: 'car-rental-with-driver',
  },
  {
    fromCategorySlug: 'auto-services',
    fromServiceSlug: 'mechanic',
    toCategorySlug: 'auto-services',
    toServiceSlug: 'engine-and-mechanical-repair',
  },
  {
    fromCategorySlug: 'auto-services',
    fromServiceSlug: 'car-wash',
    toCategorySlug: 'auto-services',
    toServiceSlug: 'car-wash-and-detailing',
  },
];

const TYPE_REMAP: Record<string, string> = {
  car: 'sedan',
};

export type VendorRateSnapshot = {
  id: string;
  dimMin: number;
  dimMax: number;
  basis: 'per_unit' | 'total';
  priceMinor: number;
  currency: 'NGN';
};

export type VendorAddonSnapshot = {
  id: string;
  name: string;
  priceMinor: number;
};

export type VendorServiceSnapshot = {
  id: string;
  vendorId: string;
  categorySlug: string;
  serviceSlug: string;
  typeSlugs: string[];
  status: 'draft' | 'active' | 'paused' | 'archived';
  rates: VendorRateSnapshot[];
  addons: VendorAddonSnapshot[];
};

export type PinnedCatalogRequest = {
  id: string;
  catalogVersionId: string | null;
  categorySlug: string;
  serviceSlug: string;
};

export type CatalogRemapReportRow = {
  vendorId: string;
  fromCategorySlug: string;
  fromServiceSlug: string;
  toCategorySlug: string;
  toServiceSlug: string;
  rateCount: number;
  addonCount: number;
  rateIds: string[];
  addonIds: string[];
  archivedServiceId: string;
  survivingServiceId: string;
  notice: string;
};

export type CatalogRestructureResult = {
  services: VendorServiceSnapshot[];
  requests: PinnedCatalogRequest[];
  report: CatalogRemapReportRow[];
};

function remapKey(categorySlug: string, serviceSlug: string): string {
  return `${categorySlug}:${serviceSlug}`;
}

const REMAP_BY_KEY = new Map(
  CATALOG_SERVICE_REMAP.map((row) => [remapKey(row.fromCategorySlug, row.fromServiceSlug), row]),
);

function cloneService(service: VendorServiceSnapshot): VendorServiceSnapshot {
  return {
    ...service,
    typeSlugs: [...service.typeSlugs],
    rates: service.rates.map((rate) => ({ ...rate })),
    addons: service.addons.map((addon) => ({ ...addon })),
  };
}

function mapTypeSlug(slug: string): string {
  return TYPE_REMAP[slug] ?? slug;
}

export function vendorRemapNotice(rows: readonly CatalogRemapReportRow[]): string {
  if (rows.length === 0) {
    return '';
  }
  const moves = rows
    .map(
      (row) =>
        `${row.fromServiceSlug} is now ${row.toServiceSlug} under Auto Services. Your prices are unchanged.`,
    )
    .join(' ');
  return `AskAlert updated the catalog. ${moves} Open My Services to review.`;
}

export function applyCatalogRestructure(input: {
  services: readonly VendorServiceSnapshot[];
  requests: readonly PinnedCatalogRequest[];
}): CatalogRestructureResult {
  const requests = input.requests.map((request) => ({ ...request }));
  const services = input.services.map(cloneService);
  const report: CatalogRemapReportRow[] = [];

  const pending = services.filter((service) =>
    REMAP_BY_KEY.has(remapKey(service.categorySlug, service.serviceSlug)),
  );

  for (const source of pending) {
    if (source.status === 'archived') {
      continue;
    }
    const rule = REMAP_BY_KEY.get(remapKey(source.categorySlug, source.serviceSlug));
    if (!rule) {
      continue;
    }

    const survivor = services.find(
      (service) =>
        service.vendorId === source.vendorId &&
        service.categorySlug === rule.toCategorySlug &&
        service.serviceSlug === rule.toServiceSlug &&
        service.status !== 'archived' &&
        service.id !== source.id,
    );

    const rateIds = source.rates.map((rate) => rate.id);
    const addonIds = source.addons.map((addon) => addon.id);
    let survivingId = source.id;

    if (!survivor) {
      source.categorySlug = rule.toCategorySlug;
      source.serviceSlug = rule.toServiceSlug;
      source.typeSlugs = source.typeSlugs.map(mapTypeSlug);
    } else {
      survivor.rates = [...survivor.rates, ...source.rates.map((rate) => ({ ...rate }))];
      survivor.addons = [...survivor.addons, ...source.addons.map((addon) => ({ ...addon }))];
      survivor.typeSlugs = [...new Set([...survivor.typeSlugs, ...source.typeSlugs.map(mapTypeSlug)])];
      source.status = 'archived';
      source.rates = [];
      source.addons = [];
      survivingId = survivor.id;
    }

    const row: CatalogRemapReportRow = {
      vendorId: source.vendorId,
      fromCategorySlug: rule.fromCategorySlug,
      fromServiceSlug: rule.fromServiceSlug,
      toCategorySlug: rule.toCategorySlug,
      toServiceSlug: rule.toServiceSlug,
      rateCount: rateIds.length,
      addonCount: addonIds.length,
      rateIds,
      addonIds,
      archivedServiceId: source.id,
      survivingServiceId: survivingId,
      notice: '',
    };
    report.push(row);
  }

  const notices = new Map<string, string>();
  for (const vendorId of new Set(report.map((row) => row.vendorId))) {
    const rows = report.filter((row) => row.vendorId === vendorId);
    notices.set(vendorId, vendorRemapNotice(rows));
  }
  for (const row of report) {
    row.notice = notices.get(row.vendorId) ?? '';
  }

  return { services, requests, report };
}

export function reverseCatalogRestructure(
  current: readonly VendorServiceSnapshot[],
  before: readonly VendorServiceSnapshot[],
  report: readonly CatalogRemapReportRow[],
): VendorServiceSnapshot[] {
  if (report.length === 0) {
    return current.map(cloneService);
  }
  const touched = new Set(report.map((row) => row.vendorId));
  return [
    ...current.filter((service) => !touched.has(service.vendorId)).map(cloneService),
    ...before.filter((service) => touched.has(service.vendorId)).map(cloneService),
  ];
}

export function redirectArchivedCatalogMatch(
  input: {
    categorySlug: string | null;
    typeSlug: string | null;
    serviceSlugs: readonly string[];
  },
  seeds: readonly CatalogCategorySeed[],
): { categorySlug: string | null; typeSlug: string | null; serviceSlugs: string[] } {
  const categorySlug = input.categorySlug;
  if (!categorySlug) {
    return {
      categorySlug: null,
      typeSlug: input.typeSlug,
      serviceSlugs: [...input.serviceSlugs],
    };
  }

  const seed = seeds.find((item) => item.category_slug === categorySlug);
  const targetSlug =
    seed?.status === 'archived' && seed.redirect_slug ? seed.redirect_slug : categorySlug;

  const serviceSlugs = [
    ...new Set(
      input.serviceSlugs.map((serviceSlug) => {
        const rule = REMAP_BY_KEY.get(remapKey(categorySlug, serviceSlug));
        return rule?.toServiceSlug ?? serviceSlug;
      }),
    ),
  ];

  const typeSlug = input.typeSlug ? mapTypeSlug(input.typeSlug) : null;
  return { categorySlug: targetSlug, typeSlug, serviceSlugs };
}
