'use client';

import { CATEGORY_AVAILABILITY_MESSAGE } from '@askalert/catalog';
import { Card, Section } from '@askalert/ui';
import { buyerTileAvailability, mergeBuyerCategories } from '../../lib/buyer-categories';
import { useCatalogVersion } from '../../lib/catalog/catalog-sync';
import { highlightServiceNames } from '../../lib/catalog/service-highlights';

export function Categories() {
  // Re-reads the catalog when a new version is published.
  useCatalogVersion();
  const categories = mergeBuyerCategories([]);

  return (
    <Section
      id="categories"
      eyebrow="Browse"
      title="Categories"
      description="Start with what is live in Lagos. More categories are on the way."
      className="scroll-mt-24"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {categories.map((category) => {
          const availability = buyerTileAvailability(category.status);
          const open = availability === 'full' || availability === 'concierge';
          const services = highlightServiceNames(category.slug, 3);
          const note =
            CATEGORY_AVAILABILITY_MESSAGE[availability] ?? (open ? 'Live in Lagos' : 'Coming soon');
          return (
            <Card
              key={category.slug}
              className={
                open
                  ? 'min-h-28 border-orange-500/25 bg-linear-to-br from-card to-orange-500/5'
                  : 'min-h-28 border-dashed border-border bg-transparent opacity-90'
              }
            >
              <p className="text-lg font-bold text-foreground">{category.name}</p>
              {services.length > 0 ? (
                <p className="mt-1 text-sm text-muted-foreground">{services.join(', ')}</p>
              ) : null}
              <p
                className={
                  open
                    ? 'mt-2 text-sm font-medium text-orange-700 dark:text-orange-400'
                    : 'mt-2 text-sm text-muted-foreground'
                }
              >
                {note}
              </p>
            </Card>
          );
        })}
      </div>
    </Section>
  );
}
