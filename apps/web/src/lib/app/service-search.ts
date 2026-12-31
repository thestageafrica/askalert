import {
  buildSnapshotFromSeed,
  CATALOG_STRUCTURE_VERSION,
  categoryAvailability,
  findCatalogSeedBySlug,
  isServiceOffered,
  resolveCatalogTree,
  type ResolvedCatalogTree,
} from '@askalert/catalog';
import { emptyBuyerRequestDraft, type BuyerRequestDraft } from './buyer-request';

/** The least a category needs for us to list its services. */
export type SearchableCategory = {
  slug: string;
  name: string;
  status: string;
};

export type ServiceEntry = {
  key: string;
  categorySlug: string;
  categoryName: string;
  typeSlug: string;
  typeName: string;
  serviceSlug: string;
  serviceName: string;
  /** Words from the service name and its aliases. */
  serviceWords: readonly string[];
  /** Words from the category, type, service and every alias. */
  words: readonly string[];
};

export type ServiceGroup = {
  categorySlug: string;
  categoryName: string;
  entries: ServiceEntry[];
};

function isLive(status: string): boolean {
  return status === 'pilot' || status === 'live';
}

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Plain plural handling so "repairs" finds "repair". */
function stem(word: string): string {
  return word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word;
}

function toWords(values: readonly string[]): string[] {
  const words = new Set<string>();
  for (const value of values) {
    for (const word of normalizeText(value).split(' ')) {
      if (word) {
        words.add(stem(word));
      }
    }
  }
  return [...words];
}

/** Every live service, grouped by the categories the buyer can use. */
export function buildServiceIndex(categories: readonly SearchableCategory[]): ServiceEntry[] {
  const entries: ServiceEntry[] = [];

  for (const category of categories) {
    if (!isLive(category.status)) {
      continue;
    }
    const seed = findCatalogSeedBySlug(category.slug);
    if (!seed || categoryAvailability(seed.status) === 'hidden' || seed.status === 'archived') {
      continue;
    }
    const tree: ResolvedCatalogTree = resolveCatalogTree(buildSnapshotFromSeed(seed));
    const categoryTexts = [category.name, ...seed.aliases.map((item) => item.alias)];
    const seen = new Set<string>();

    for (const type of tree.types) {
      if (type.status !== 'active') {
        continue;
      }
      for (const service of type.services) {
        if (seen.has(service.slug) || !isServiceOffered(seed.category_slug, service.slug)) {
          continue;
        }
        seen.add(service.slug);
        const typeNames = tree.types
          .filter((item) => item.services.some((row) => row.slug === service.slug))
          .map((item) => item.name);
        const typeAliases = tree.types
          .filter((item) => item.services.some((row) => row.slug === service.slug))
          .flatMap((item) => item.aliases.map((alias) => alias.alias));
        const serviceTexts = [service.name, ...service.aliases.map((item) => item.alias)];

        entries.push({
          key: `${category.slug}::${service.slug}`,
          categorySlug: category.slug,
          categoryName: category.name,
          typeSlug: type.slug,
          typeName: type.name,
          serviceSlug: service.slug,
          serviceName: service.name,
          serviceWords: toWords(serviceTexts),
          words: toWords([...categoryTexts, ...typeNames, ...typeAliases, ...serviceTexts]),
        });
      }
    }
  }

  return entries;
}

function tokens(query: string): string[] {
  return normalizeText(query)
    .split(' ')
    .filter(Boolean)
    .map(stem);
}

/** Short words like "AC" must match whole words. Longer ones match the start of a word. */
function tokenMatches(token: string, words: readonly string[]): boolean {
  if (token.length <= 2) {
    return words.includes(token);
  }
  return words.some((word) => word.startsWith(token));
}

function entryScore(entry: ServiceEntry, queryTokens: readonly string[]): number {
  if (queryTokens.length === 0) {
    return 1;
  }
  if (!queryTokens.every((token) => tokenMatches(token, entry.words))) {
    return 0;
  }
  const inService = queryTokens.every((token) => tokenMatches(token, entry.serviceWords));
  return inService ? 2 : 1;
}

/** Services that match the words typed. Best matches first. An empty search returns all. */
export function searchServices(
  entries: readonly ServiceEntry[],
  query: string,
): ServiceEntry[] {
  const queryTokens = tokens(query);
  return entries
    .map((entry, index) => ({ entry, index, score: entryScore(entry, queryTokens) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((row) => row.entry);
}

/** What to search for after someone spoke: all of it when that finds something, else the words that do ("I need my AC repaired" becomes "ac repaired"). */
export function searchFromSpeech(entries: readonly ServiceEntry[], said: string): string {
  if (searchServices(entries, said).length > 0) return said;
  const kept: string[] = [];
  for (const word of normalizeText(said).split(' ')) {
    const short = word.length > 5 ? word.replace(/(?:ed|ing)$/, '') : word;
    if (word.length > 1 && !SMALL_WORDS.has(word) && searchServices(entries, [...kept, short].join(' ')).length > 0) kept.push(short);
  }
  return kept.length > 0 ? kept.join(' ') : said;
}
const SMALL_WORDS = new Set(['an', 'and', 'at', 'can', 'do', 'for', 'get', 'have', 'help', 'in', 'is', 'it', 'me', 'my', 'need', 'of', 'on', 'please', 'someone', 'the', 'to', 'want', 'who', 'will', 'with']);

/** Categories that hold at least one service matching the search. */
export function categorySlugsWithMatch(
  entries: readonly ServiceEntry[],
  query: string,
): Set<string> {
  return new Set(searchServices(entries, query).map((entry) => entry.categorySlug));
}

/** Names of the best matching services in one category. */
export function matchingServiceNames(
  entries: readonly ServiceEntry[],
  query: string,
  categorySlug: string,
  limit: number,
): string[] {
  return searchServices(
    entries.filter((entry) => entry.categorySlug === categorySlug),
    query,
  )
    .slice(0, limit)
    .map((entry) => entry.serviceName);
}

/** Keep category order, then service order within each category. */
export function groupServices(entries: readonly ServiceEntry[]): ServiceGroup[] {
  const groups = new Map<string, ServiceGroup>();
  for (const entry of entries) {
    const group = groups.get(entry.categorySlug) ?? {
      categorySlug: entry.categorySlug,
      categoryName: entry.categoryName,
      entries: [],
    };
    group.entries.push(entry);
    groups.set(entry.categorySlug, group);
  }
  return [...groups.values()];
}

export function startRequestHref(entry: ServiceEntry): string {
  const params = new URLSearchParams({ type: entry.typeSlug, service: entry.serviceSlug });
  return `/app/new/${entry.categorySlug}/?${params.toString()}`;
}

export type ServicePrefill = {
  typeSlug: string;
  serviceSlug: string;
  quantity: number;
};

/**
 * The draft for "Start Request" on one service. It opens on step 2 (the category type)
 * with the type and the service already picked. The buyer taps Continue.
 */
export function draftFromServicePrefill(
  categorySlug: string,
  prefill: ServicePrefill,
): BuyerRequestDraft {
  return emptyBuyerRequestDraft({
    categorySlug,
    catalogVersion: CATALOG_STRUCTURE_VERSION,
    typeSlug: prefill.typeSlug,
    items: [{ serviceSlug: prefill.serviceSlug, quantity: prefill.quantity, attributes: {} }],
    currentStep: 'type',
  });
}

/** Read ?type=&service= from the address and check both exist in the category. */
export function readServicePrefill(
  search: string,
  tree: ResolvedCatalogTree | null,
): ServicePrefill | null {
  if (!tree) {
    return null;
  }
  const params = new URLSearchParams(search);
  const typeSlug = params.get('type');
  const serviceSlug = params.get('service');
  if (!typeSlug || !serviceSlug) {
    return null;
  }
  const type = tree.types.find((item) => item.slug === typeSlug && item.status === 'active');
  const service = type?.services.find((item) => item.slug === serviceSlug);
  if (!type || !service) {
    return null;
  }
  return { typeSlug, serviceSlug, quantity: service.min_value ?? 1 };
}
