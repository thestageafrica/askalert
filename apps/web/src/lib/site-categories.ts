'use client';

/**
 * The categories the public site shows, from the same source as the buyer app's home grid: the category seeds, with the published
 * catalog from Admin on top (useCatalogVersion re-reads it when a new one is published). "Open now" means a buyer can start a
 * request: live, or pilot ("Request it, we will confirm"). Paused is "Coming soon". Hidden categories never show.
 */
import { CATEGORY_AVAILABILITY_MESSAGE } from '@askalert/catalog';
import { buyerTileAvailability, mergeBuyerCategories } from './buyer-categories';
import { useCatalogVersion } from './catalog/catalog-sync';
import { highlightServiceNames } from './catalog/service-highlights';

/** `open`: a buyer can ask now. `onRequest`: open, but AskAlert confirms each job by hand first (concierge). */
export type SiteCategory = { slug: string; name: string; open: boolean; onRequest: boolean; note: string; services: string[] };

export function siteCategories(): SiteCategory[] {
  return mergeBuyerCategories([]).flatMap((category) => {
    const availability = buyerTileAvailability(category.status);
    if (availability === 'hidden' || availability === 'redirect') return [];
    const open = availability === 'full' || availability === 'concierge';
    return [{
      slug: category.slug,
      name: category.name,
      open,
      onRequest: availability === 'concierge',
      note: CATEGORY_AVAILABILITY_MESSAGE[availability] ?? (open ? 'Open now' : 'Coming soon'),
      services: highlightServiceNames(category.slug, 3),
    }];
  });
}

export function useSiteCategories(): SiteCategory[] {
  useCatalogVersion();
  return siteCategories();
}
