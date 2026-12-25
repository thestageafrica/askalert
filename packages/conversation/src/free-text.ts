import { readMoney } from './money-read';
import {
  categoryAvailability,
  findCatalogSeedBySlug,
  flattenSnapshotAliases,
  buildSnapshotFromSeed,
  listCatalogSeeds,
  isServiceOffered,
  listLiveCatalogSeeds,
  matchAlias,
  redirectArchivedCatalogMatch,
  type CatalogCategorySeed,
} from '@askalert/catalog';
import { isLocationActiveForCategory, listGeoSeedNodes, matchGeoAlias } from '@askalert/geo';
import type { CaptureDraft, CatalogGapTerm } from './types';

export type FreeTextParseResult = {
  draftPatch: Partial<CaptureDraft>;
  gaps: CatalogGapTerm[];
  confidence: 'high' | 'medium' | 'low';
  notes: string[];
};

const MONTHS: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

function parseLooseDate(text: string, now = new Date()): string | null {
  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const dayMonth = text.match(/\b(\d{1,2})\s+([A-Za-z]+)\b/);
  if (dayMonth) {
    const month = MONTHS[dayMonth[2]!.toLowerCase()];
    if (month) {
      const year = now.getFullYear();
      const day = Number(dayMonth[1]);
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return null;
}

function parseGuests(text: string): number | null {
  const match =
    text.match(/\b(\d{2,4})\s*(guests?|pax|people|persons?)\b/i) ??
    text.match(/\bfor\s+(\d{2,4})\b/i);
  if (!match) {
    return null;
  }
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function parseBudgetNaira(text: string): number | null {
  // Only a figure said to be a budget, or written with "k", counts. Two amounts are asked again.
  const said = /\b(?:budget|max|under)\b/i.exec(text);
  if (said) return readMoney(text.slice(said.index)).amountMinor;
  return /\d\s*k\b/i.test(text) ? readMoney(text).amountMinor : null;
}

/**
 * Rules-first free-text extraction. Model may only choose from provided catalog/geo IDs.
 * Unknown terms go to catalog gaps.
 */
export function parseFreeTextRequest(
  text: string,
  options?: { seeds?: readonly CatalogCategorySeed[]; now?: Date },
): FreeTextParseResult {
  // Only live categories are matched. An archived one that points elsewhere still is, so old
  // wording like "car hire" lands on its replacement.
  const seeds = (
    options?.seeds ??
    listCatalogSeeds().filter(
      (seed) =>
        categoryAvailability(seed.status) === 'full' ||
        (seed.status === 'archived' && Boolean(seed.redirect_slug)),
    )
  // An archived category is judged by where it redirects, so old wording cannot reach a switched-off service.
  ).map((seed) => ({ ...seed, services: seed.services.filter((s) => isServiceOffered(seed.redirect_slug ?? seed.category_slug, s.slug)) }));
  const nodes = listGeoSeedNodes();
  const notes: string[] = [];
  const gaps: CatalogGapTerm[] = [];
  const draftPatch: Partial<CaptureDraft> = {};

  let categorySlug: string | null = null;
  let typeSlug: string | null = null;
  const serviceSlugs = new Set<string>();

  for (const seed of seeds) {
    const snapshot = buildSnapshotFromSeed(seed);
    const aliases = flattenSnapshotAliases(snapshot.aliases, seed.category_slug);
    const hit = matchAlias(text, aliases);
    if (!hit) {
      continue;
    }
    const entitySlug = hit.entityId.includes(':')
      ? hit.entityId.slice(hit.entityId.indexOf(':') + 1)
      : hit.entityId;
    if (hit.entity === 'category') {
      categorySlug = seed.category_slug;
      notes.push(`Matched category via “${hit.alias}”.`);
    } else if (hit.entity === 'type') {
      categorySlug = seed.category_slug;
      typeSlug = entitySlug;
      notes.push(`Matched type via “${hit.alias}”.`);
    } else if (hit.entity === 'service') {
      categorySlug = seed.category_slug;
      serviceSlugs.add(entitySlug);
      notes.push(`Matched service via “${hit.alias}”.`);
    }
  }

  // Direct name contains for common English words when alias miss.
  const lower = text.toLowerCase();
  for (const seed of seeds) {
    if (!categorySlug && lower.includes(seed.category_name.toLowerCase())) {
      categorySlug = seed.category_slug;
    }
    for (const type of seed.types) {
      if (!typeSlug && lower.includes(type.name.toLowerCase())) {
        categorySlug = seed.category_slug;
        typeSlug = type.slug;
      }
    }
    for (const service of seed.services) {
      if (lower.includes(service.name.toLowerCase())) {
        categorySlug = seed.category_slug;
        serviceSlugs.add(service.slug);
      }
    }
  }

  if (/wedding|owambe|burial|funeral|birthday|naming|party/.test(lower)) {
    categorySlug = categorySlug ?? 'events';
    if (!typeSlug) {
      if (/wedding|owambe/.test(lower)) {
        typeSlug = 'wedding';
      } else if (/burial|funeral/.test(lower)) {
        typeSlug = 'burial-funeral';
      } else if (/birthday/.test(lower)) {
        typeSlug = 'birthday';
      } else if (/naming/.test(lower)) {
        typeSlug = 'naming-ceremony';
      }
    }
  }

  // Asking to see a place to rent or buy is a property viewing, not a shortlet stay or a repair.
  const place = '\\b(apartment|flat|house|duplex|property|office|shop|land)\\b';
  const intent = '(\\bview(ing)?\\b|to rent|to buy|for rent|for sale)';
  const viewing = new RegExp(`house\\s*hunt|property viewing|${intent}.{0,40}${place}|${place}.{0,40}${intent}`).test(lower);

  if (/home\s*care|cleaner|cleaning/.test(lower)) {
    categorySlug = 'home-care';
  } else if (viewing && seeds.some((seed) => seed.category_slug === 'real-estate')) {
    categorySlug = 'real-estate';
    serviceSlugs.add('property-viewing');
  } else if (/shortlet|apartment|airbnb/.test(lower)) {
    categorySlug = categorySlug === 'events' ? categorySlug : 'shortlets';
  }

  const geoHits = matchGeoAlias(text, [...nodes], { limit: 8 }).filter(
    (hit) => hit.node.level !== 'country' && hit.node.status === 'active',
  );
  const rankedGeo = [...geoHits].sort((a, b) => {
    const rank = (level: string) =>
      level === 'neighbourhood' ? 3 : level === 'area' ? 2 : level === 'state' ? 1 : 0;
    const lengthScore = (name: string) => name.length;
    return (
      rank(b.node.level) - rank(a.node.level) ||
      lengthScore(b.node.name) - lengthScore(a.node.name)
    );
  });
  // Prefer an exact longer place phrase when present (e.g. Lekki Phase 1 over Lekki).
  const phase1 = nodes.find(
    (node) =>
      node.slug === 'lekki-phase-1' &&
      /lekki\s*phase\s*1|lekky\s*phase\s*1/i.test(text),
  );
  const vi = nodes.find(
    (node) =>
      node.slug === 'victoria-island' &&
      /\b(vi|victoria\s*island)\b/i.test(text),
  );
  const bestGeo = phase1 ?? vi ?? rankedGeo[0]?.node;
  if (bestGeo) {
    draftPatch.locationSlug = bestGeo.slug;
    if (bestGeo.level === 'state') {
      draftPatch.stateSlug = bestGeo.slug;
    } else {
      const parent = nodes.find((node) => node.id === bestGeo.parentId);
      if (parent?.level === 'state') {
        draftPatch.stateSlug = parent.slug;
      } else if (parent?.parentId) {
        const grand = nodes.find((node) => node.id === parent.parentId);
        if (grand?.level === 'state') {
          draftPatch.stateSlug = grand.slug;
        }
      }
    }
    notes.push(`Matched location “${bestGeo.name}”.`);
  }

  const guests = parseGuests(text);
  const date = parseLooseDate(text, options?.now);
  const budget = parseBudgetNaira(text);

  const redirected = redirectArchivedCatalogMatch(
    {
      categorySlug,
      typeSlug,
      serviceSlugs: [...serviceSlugs],
    },
    seeds,
  );
  categorySlug = redirected.categorySlug;
  typeSlug = redirected.typeSlug;
  let redirectedServices = redirected.serviceSlugs;

  // The wording rules above can name a category that is not live. Drop it, so a draft or
  // paused category never starts a request on WhatsApp.
  if (categorySlug && !seeds.some((seed) => seed.category_slug === categorySlug)) {
    categorySlug = null;
    typeSlug = null;
    redirectedServices = [];
  }
  // A place the category is not switched on for is asked again in the list.
  if (
    categorySlug &&
    draftPatch.locationSlug &&
    !isLocationActiveForCategory(categorySlug, draftPatch.locationSlug)
  ) {
    delete draftPatch.locationSlug;
    delete draftPatch.stateSlug;
  }

  if (categorySlug) {
    draftPatch.categorySlug = categorySlug;
  }
  if (typeSlug) {
    draftPatch.typeSlug = typeSlug;
  }
  if (redirectedServices.length > 0) {
    draftPatch.items = redirectedServices.map((serviceSlug) => ({
      serviceSlug,
      quantity: guests,
    }));
  } else if (guests != null && categorySlug === 'events') {
    // Default catering when guests mentioned for events.
    draftPatch.items = [{ serviceSlug: 'catering', quantity: guests }];
    notes.push('Assumed catering from guest count.');
  }
  if (date) {
    draftPatch.startDate = date;
  }
  if (budget != null) {
    draftPatch.budgetMaxMinor = budget;
  }

  // Log unknown token-ish phrases that look like service asks but didn't match.
  const unknownish = text.match(/\b(?:need|want|find)\s+([a-zA-Z][a-zA-Z\s-]{2,40})\b/i);
  if (unknownish && serviceSlugs.size === 0 && !matchAlias(unknownish[1]!, [])) {
    const term = unknownish[1]!.trim();
    const anyHit = seeds.some((seed) => {
      const snapshot = buildSnapshotFromSeed(seed);
      return Boolean(
        matchAlias(term, flattenSnapshotAliases(snapshot.aliases, seed.category_slug)),
      );
    });
    if (!anyHit && term.length > 2) {
      gaps.push({
        id: `gap_${Date.now()}`,
        term,
        createdAt: new Date().toISOString(),
      });
      notes.push(`Logged catalog gap for “${term}”.`);
    }
  }

  const filled = [
    draftPatch.categorySlug,
    draftPatch.typeSlug,
    draftPatch.items?.length,
    draftPatch.locationSlug,
    draftPatch.startDate,
  ].filter(Boolean).length;

  return {
    draftPatch,
    gaps,
    confidence: filled >= 4 ? 'high' : filled >= 2 ? 'medium' : 'low',
    notes,
  };
}

export function constrainedOptionsForPrompt(categorySlug?: string | null): {
  categories: string[];
  types: string[];
  services: string[];
  locations: string[];
} {
  const seeds = listLiveCatalogSeeds();
  const seed = categorySlug ? findCatalogSeedBySlug(categorySlug) : null;
  const active = seed && categoryAvailability(seed.status) === 'full' ? [seed] : seeds;
  return {
    categories: seeds.map((item) => item.category_slug),
    types: active.flatMap((item) => item.types.map((type) => type.slug)),
    services: active.flatMap((item) => item.services.map((service) => service.slug)),
    locations: listGeoSeedNodes()
      .filter((node) => node.level !== 'country')
      .map((node) => node.slug),
  };
}
