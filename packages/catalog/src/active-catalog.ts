import { z } from 'zod';
import type { CatalogCategorySeed, CatalogCategoryStatus } from './schemas';
import { validateCatalogSeed } from './validate-catalog-seed';

/**
 * The catalog every surface reads (Prompt 80). It starts as the built-in seed (version 0) and is
 * replaced by the published snapshot from Supabase once a surface has fetched it.
 */
export type ActiveCatalog = {
  /** Published catalog version. 0 means the built-in seed is in use. */
  version: number;
  seeds: readonly CatalogCategorySeed[];
};

let active: ActiveCatalog | null = null;
const listeners = new Set<() => void>();

export function setActiveCatalog(next: ActiveCatalog | null): void {
  if (active?.version === next?.version && active?.seeds === next?.seeds) return;
  active = next;
  for (const listener of listeners) listener();
}

export function getActiveCatalog(): ActiveCatalog | null {
  return active;
}

/** Version the surface currently sees. 0 means the built-in seed. */
export function getActiveCatalogVersion(): number {
  return active?.version ?? 0;
}

export function subscribeActiveCatalog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export type CategoryAvailability = 'hidden' | 'concierge' | 'full' | 'back_soon' | 'redirect';

/** Plain-English status rules. Draft is hidden everywhere. */
export function categoryAvailability(status: CatalogCategoryStatus): CategoryAvailability {
  switch (status) {
    case 'draft':
      return 'hidden';
    case 'pilot':
      return 'concierge';
    case 'live':
      return 'full';
    case 'paused':
      return 'back_soon';
    case 'archived':
      return 'redirect';
  }
}

export const CATEGORY_AVAILABILITY_MESSAGE: Readonly<
  Record<CategoryAvailability, string | null>
> = {
  hidden: null,
  concierge: 'Request it, we will confirm',
  full: null,
  back_soon: 'Back soon',
  redirect: null,
};

const publishedCatalogSchema = z.object({
  version: z.number().int().positive(),
  published_at: z.string().nullable().optional(),
  categories: z.array(z.unknown()),
});

export type PublishedCatalog = {
  version: number;
  publishedAt: string | null;
  seeds: readonly CatalogCategorySeed[];
};

/**
 * Parses the payload from `catalog_get_published` / `catalog_get_version`.
 * Returns null when nothing is published or any category is invalid, so the caller
 * keeps the last good snapshot instead of showing a half-broken catalog.
 */
export function parsePublishedCatalog(payload: unknown): PublishedCatalog | null {
  const parsed = publishedCatalogSchema.safeParse(payload);
  if (!parsed.success) return null;
  const seeds: CatalogCategorySeed[] = [];
  for (const raw of parsed.data.categories) {
    const result = validateCatalogSeed(raw);
    if (!result.ok || !result.seed) return null;
    seeds.push(result.seed);
  }
  return {
    version: parsed.data.version,
    publishedAt: parsed.data.published_at ?? null,
    seeds,
  };
}
