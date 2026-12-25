import { getActiveCatalog } from '../active-catalog';
import { isServiceOffered } from '../travel';
import type { CatalogCategorySeed } from '../schemas';
import { validateCatalogSeed } from '../validate-catalog-seed';
import autoServices from './auto-services.json' with { type: 'json' };
import beautyAtHome from './beauty-at-home.json' with { type: 'json' };
import carHire from './car-hire.json' with { type: 'json' };
import carpentry from './carpentry.json' with { type: 'json' };
import events from './events.json' with { type: 'json' };
import homeCare from './home-care.json' with { type: 'json' };
import professionalServices from './professional-services.json' with { type: 'json' };
import realEstate from './real-estate.json' with { type: 'json' };
import security from './security.json' with { type: 'json' };
import shortlets from './shortlets.json' with { type: 'json' };
import tailoring from './tailoring.json' with { type: 'json' };
import tutors from './tutors.json' with { type: 'json' };

const seedInputs: ReadonlyArray<{ slug: string; data: unknown }> = [
  { slug: 'events', data: events },
  { slug: 'shortlets', data: shortlets },
  { slug: 'security', data: security },
  { slug: 'car-hire', data: carHire },
  { slug: 'beauty-at-home', data: beautyAtHome },
  { slug: 'home-care', data: homeCare },
  { slug: 'auto-services', data: autoServices },
  { slug: 'tailoring', data: tailoring },
  { slug: 'carpentry', data: carpentry },
  { slug: 'professional-services', data: professionalServices },
  { slug: 'tutors', data: tutors },
  { slug: 'real-estate', data: realEstate },
];

function loadSeed(slug: string, input: unknown): CatalogCategorySeed {
  const result = validateCatalogSeed(input);
  if (!result.ok || !result.seed) {
    throw new Error(`Invalid catalog seed "${slug}":\n- ${result.errors.join('\n- ')}`);
  }
  return result.seed;
}

export const catalogSeeds: readonly CatalogCategorySeed[] = seedInputs.map(({ slug, data }) =>
  loadSeed(slug, data),
);

export type CatalogSeedSlug = (typeof seedInputs)[number]['slug'];

/** Built-in seed. Used for local development and as the last resort when nothing is published. */
export function listBuiltInCatalogSeeds(): readonly CatalogCategorySeed[] {
  return catalogSeeds;
}

/** Every category in the catalog every surface currently sees, including paused and archived. */
export function listCatalogSeeds(): readonly CatalogCategorySeed[] {
  return getActiveCatalog()?.seeds ?? catalogSeeds;
}

/** Categories a buyer or vendor can see: pilot, live and paused. Draft and archived are hidden. */
export function listVisibleCatalogSeeds(): readonly CatalogCategorySeed[] {
  return listCatalogSeeds().filter(
    (seed) => seed.status === 'pilot' || seed.status === 'live' || seed.status === 'paused',
  );
}

/** Live categories only. WhatsApp lists and matching use this. */
export function listLiveCatalogSeeds(): readonly CatalogCategorySeed[] {
  return listCatalogSeeds()
    .filter((seed) => seed.status === 'live')
    .map((seed) => {
      const services = seed.services.filter((s) => isServiceOffered(seed.category_slug, s.slug));
      return services.length === seed.services.length ? seed : { ...seed, services };
    });
}

export function listCatalogCategorySlugs(): readonly string[] {
  return listCatalogSeeds().map((seed) => seed.category_slug);
}

export function findCatalogSeedBySlug(slug: string): CatalogCategorySeed | undefined {
  return listCatalogSeeds().find((seed) => seed.category_slug === slug);
}