import {
  categoryAvailability,
  findCatalogSeedBySlug,
  getActiveCatalogVersion,
  type CategoryAvailability,
} from '@askalert/catalog';
import { listSeedCategories, type CategoryConfig } from '@askalert/category-engine';

/** Old car-hire tiles stay in admin. Buyers use Auto services. */
const HIDDEN_FROM_BUYER = new Set(['car-hire', 'car-hire-with-driver']);

/**
 * The home grid must show every catalog category, including ones the
 * production category table has not published yet. A seed marked pilot
 * stays startable when an older database row is still draft.
 *
 * Once admin has published a catalog, the published catalog decides which categories
 * show, what they are called and whether they are pilot, live or paused. Draft and archived
 * categories do not show at all.
 */
export function mergeBuyerCategories(remote: readonly CategoryConfig[]): CategoryConfig[] {
  const bySlug = new Map(listSeedCategories().map((category) => [category.slug, category]));

  for (const row of remote) {
    const seed = bySlug.get(row.slug);
    if (seed && (seed.status === 'pilot' || seed.status === 'live') && row.status !== 'live') {
      bySlug.set(row.slug, { ...row, status: seed.status, name: seed.name });
      continue;
    }
    bySlug.set(row.slug, row);
  }

  const merged = [...bySlug.values()].filter((category) => !HIDDEN_FROM_BUYER.has(category.slug));
  return merged.flatMap((category) => {
    const shown = applyPublishedCatalog(category);
    return shown ? [shown] : [];
  });
}

/**
 * Applies the published catalog to one category. Returns undefined when the catalog hides it
 * (draft, archived or not in the catalog). Before anything is published, it returns the
 * category unchanged.
 */
export function applyPublishedCatalog(category: CategoryConfig): CategoryConfig | undefined {
  if (getActiveCatalogVersion() === 0) return category;
  const published = findCatalogSeedBySlug(category.slug);
  if (!published) return undefined;
  const availability = categoryAvailability(published.status);
  if (availability === 'hidden' || availability === 'redirect') return undefined;
  return {
    ...category,
    name: published.category_name,
    status: availability === 'full' ? 'live' : availability === 'concierge' ? 'pilot' : 'paused',
  };
}

/** What a buyer sees on a category tile, given its status. */
export function buyerTileAvailability(status: string): CategoryAvailability {
  if (status === 'live') return 'full';
  if (status === 'pilot') return 'concierge';
  if (status === 'paused') return 'back_soon';
  return 'hidden';
}
