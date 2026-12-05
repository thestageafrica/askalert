import {
  buildSnapshotFromSeed,
  findCatalogSeedBySlug,
  resolveCatalogTree,
} from '@askalert/catalog';

/**
 * The first few active service names in a category, read from the live catalog.
 * Shown on the landing tiles so a renamed service shows up there too.
 */
export function highlightServiceNames(categorySlug: string, limit: number): string[] {
  const seed = findCatalogSeedBySlug(categorySlug);
  if (!seed) return [];
  const tree = resolveCatalogTree(buildSnapshotFromSeed(seed));
  const names: string[] = [];
  const seen = new Set<string>();
  for (const type of tree.types) {
    if (type.status !== 'active') continue;
    for (const service of type.services) {
      if (seen.has(service.slug)) continue;
      seen.add(service.slug);
      names.push(service.name);
      if (names.length >= limit) return names;
    }
  }
  return names;
}
