import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CATEGORY_AVAILABILITY_MESSAGE,
  categoryAvailability,
  getActiveCatalogVersion,
  parsePublishedCatalog,
  setActiveCatalog,
  subscribeActiveCatalog,
} from './active-catalog';
import {
  findCatalogSeedBySlug,
  listBuiltInCatalogSeeds,
  listCatalogSeeds,
  listLiveCatalogSeeds,
  listVisibleCatalogSeeds,
} from './seeds/index';
import type { CatalogCategorySeed } from './schemas';

function seedWith(
  slug: string,
  status: CatalogCategorySeed['status'],
  extra: Partial<CatalogCategorySeed> = {},
): CatalogCategorySeed {
  const base = listBuiltInCatalogSeeds().find((seed) => seed.category_slug === 'tutors');
  if (!base) throw new Error('tutors seed missing');
  return {
    ...base,
    category_slug: slug,
    category_name: `Name of ${slug}`,
    ...extra,
    status,
  };
}

afterEach(() => {
  setActiveCatalog(null);
});

describe('active catalog', () => {
  it('uses the built-in seed until a snapshot is set, then switches and reverts', () => {
    expect(getActiveCatalogVersion()).toBe(0);
    expect(listCatalogSeeds()).toBe(listBuiltInCatalogSeeds());

    const published = [seedWith('tutors', 'live', { category_name: 'Renamed tutors' })];
    setActiveCatalog({ version: 7, seeds: published });
    expect(getActiveCatalogVersion()).toBe(7);
    expect(findCatalogSeedBySlug('tutors')?.category_name).toBe('Renamed tutors');
    expect(findCatalogSeedBySlug('events')).toBeUndefined();

    setActiveCatalog(null);
    expect(getActiveCatalogVersion()).toBe(0);
    expect(findCatalogSeedBySlug('events')).toBeDefined();
  });

  it('tells listeners when the version changes and not when it stays the same', () => {
    const listener = vi.fn();
    const stop = subscribeActiveCatalog(listener);
    const seeds = [seedWith('tutors', 'live')];
    setActiveCatalog({ version: 2, seeds });
    setActiveCatalog({ version: 2, seeds });
    expect(listener).toHaveBeenCalledTimes(1);
    setActiveCatalog({ version: 3, seeds: [seedWith('tutors', 'live')] });
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    setActiveCatalog(null);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('shows pilot, live and paused to people, and only live to WhatsApp', () => {
    setActiveCatalog({
      version: 4,
      seeds: [
        seedWith('draft-cat', 'draft'),
        seedWith('pilot-cat', 'pilot'),
        seedWith('live-cat', 'live'),
        seedWith('paused-cat', 'paused'),
        seedWith('old-cat', 'archived', { redirect_slug: 'live-cat' }),
      ],
    });
    expect(listVisibleCatalogSeeds().map((seed) => seed.category_slug)).toEqual([
      'pilot-cat',
      'live-cat',
      'paused-cat',
    ]);
    expect(listLiveCatalogSeeds().map((seed) => seed.category_slug)).toEqual(['live-cat']);
  });
});

describe('status rules', () => {
  it('maps each status to what the person sees', () => {
    expect(categoryAvailability('draft')).toBe('hidden');
    expect(categoryAvailability('pilot')).toBe('concierge');
    expect(categoryAvailability('live')).toBe('full');
    expect(categoryAvailability('paused')).toBe('back_soon');
    expect(categoryAvailability('archived')).toBe('redirect');
    expect(CATEGORY_AVAILABILITY_MESSAGE.concierge).toBe('Request it, we will confirm');
    expect(CATEGORY_AVAILABILITY_MESSAGE.back_soon).toBe('Back soon');
    expect(CATEGORY_AVAILABILITY_MESSAGE.hidden).toBeNull();
  });

  it('treats the older "active" status as live', () => {
    const [tutors] = listBuiltInCatalogSeeds().filter((seed) => seed.category_slug === 'tutors');
    expect(tutors?.status).toBe('live');
  });
});

describe('parsePublishedCatalog', () => {
  const good = seedWith('tutors', 'live');

  it('accepts a published snapshot', () => {
    const parsed = parsePublishedCatalog({
      version: 5,
      published_at: '2026-12-04T10:00:00Z',
      categories: [good],
    });
    expect(parsed?.version).toBe(5);
    expect(parsed?.publishedAt).toBe('2026-12-04T10:00:00Z');
    expect(parsed?.seeds).toHaveLength(1);
  });

  it('returns null when nothing is published or the payload is wrong', () => {
    expect(parsePublishedCatalog(null)).toBeNull();
    expect(parsePublishedCatalog({ version: 0, categories: [] })).toBeNull();
    expect(parsePublishedCatalog({ categories: [good] })).toBeNull();
  });

  it('rejects the whole snapshot when one category is invalid', () => {
    expect(
      parsePublishedCatalog({ version: 5, categories: [good, { category_slug: 'broken' }] }),
    ).toBeNull();
  });
});
