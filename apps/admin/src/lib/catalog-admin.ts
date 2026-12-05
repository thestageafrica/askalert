import { validateCatalogSeed, type CatalogCategorySeed } from '@askalert/catalog';

/**
 * Pure helpers for the catalog editor. Nothing here stores anything. Saving, publishing and
 * rollback go through the database functions in `catalog-admin-store.tsx`.
 */

export type LocalResult<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

export type AliasLanguage = 'en' | 'pcm' | 'yo' | 'ig' | 'ha';

/** Puts a category into the list. Replaces the one with the same slug, or adds it. */
export function replaceCategory(
  list: readonly CatalogCategorySeed[],
  seed: CatalogCategorySeed,
): CatalogCategorySeed[] {
  const exists = list.some((item) => item.category_slug === seed.category_slug);
  return exists
    ? list.map((item) => (item.category_slug === seed.category_slug ? seed : item))
    : [...list, seed];
}

/** Archives a service. Archived services stay in the catalog so old requests still read. */
export function archiveService(
  category: CatalogCategorySeed,
  serviceSlug: string,
): LocalResult<{ category: CatalogCategorySeed }> {
  if (!category.services.some((service) => service.slug === serviceSlug)) {
    return { ok: false, error: 'Service not found.' };
  }
  return {
    ok: true,
    category: {
      ...category,
      services: category.services.map((service) =>
        service.slug === serviceSlug ? { ...service, status: 'archived' as const } : service,
      ),
    },
  };
}

/** Adds a search word to one service. Adding the same word twice does nothing. */
export function addServiceAlias(
  category: CatalogCategorySeed,
  serviceSlug: string,
  alias: string,
  language: AliasLanguage = 'en',
): LocalResult<{ category: CatalogCategorySeed }> {
  const term = alias.trim();
  if (!term) {
    return { ok: false, error: 'The search word is empty.' };
  }
  const service = category.services.find((item) => item.slug === serviceSlug);
  if (!service) {
    return { ok: false, error: 'Pick a service to attach the word to.' };
  }
  if (service.aliases.some((item) => item.alias.toLowerCase() === term.toLowerCase())) {
    return { ok: true, category };
  }
  const nextService = { ...service, aliases: [...service.aliases, { alias: term, language }] };
  return {
    ok: true,
    category: {
      ...category,
      services: category.services.map((item) => (item.slug === serviceSlug ? nextService : item)),
    },
  };
}

/** Checks a list of categories from a file or from the browser. Every category must pass. */
export function validateCategories(list: readonly unknown[]): LocalResult<{ categories: CatalogCategorySeed[] }> {
  const categories: CatalogCategorySeed[] = [];
  for (const item of list) {
    const checked = validateCatalogSeed(item);
    if (!checked.ok || !checked.seed) {
      return { ok: false, error: checked.errors[0] ?? 'A category in the file is not valid.' };
    }
    categories.push(checked.seed);
  }
  return { ok: true, categories };
}

export function parseCatalogJson(raw: string): LocalResult<{ categories: CatalogCategorySeed[] }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'That file is not valid JSON.' };
  }
  const list =
    parsed && typeof parsed === 'object' ? (parsed as { categories?: unknown }).categories : undefined;
  if (!Array.isArray(list)) {
    return { ok: false, error: 'The file needs a categories list.' };
  }
  return validateCategories(list);
}

export function exportCatalogJson(categories: readonly CatalogCategorySeed[]): string {
  return JSON.stringify({ version: 1, categories }, null, 2);
}

/** A stable text copy of each category, used to tell which drafts have unsaved edits. */
export function savedSnapshots(categories: readonly CatalogCategorySeed[]): Record<string, string> {
  return Object.fromEntries(categories.map((item) => [item.category_slug, JSON.stringify(item)]));
}

export function unsavedSlugs(
  categories: readonly CatalogCategorySeed[],
  saved: Readonly<Record<string, string>>,
): string[] {
  return categories
    .filter((item) => saved[item.category_slug] !== JSON.stringify(item))
    .map((item) => item.category_slug);
}
