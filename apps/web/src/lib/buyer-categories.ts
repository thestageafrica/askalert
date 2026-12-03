import { listSeedCategories, type CategoryConfig } from '@askalert/category-engine';

/** Old car-hire tiles stay in admin. Buyers use Auto services. */
const HIDDEN_FROM_BUYER = new Set(['car-hire', 'car-hire-with-driver']);

/**
 * The home grid must show every catalog category, including ones the
 * production category table has not published yet. A seed marked pilot
 * stays startable when an older database row is still draft.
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

  return [...bySlug.values()].filter((category) => !HIDDEN_FROM_BUYER.has(category.slug));
}
