import { describe, expect, it } from 'vitest';
import { findCatalogSeedBySlug, type CatalogCategorySeed } from '@askalert/catalog';
import {
  addServiceAlias,
  archiveService,
  exportCatalogJson,
  parseCatalogJson,
  replaceCategory,
  savedSnapshots,
  unsavedSlugs,
} from './catalog-admin';
import { canEditCatalog, canPublishCatalog } from './roles';

function eventsSeed(): CatalogCategorySeed {
  const seed = findCatalogSeedBySlug('events');
  if (!seed) throw new Error('events seed missing');
  return seed;
}

describe('catalog admin roles', () => {
  it('lets operations and super admin edit and publish', () => {
    expect(canEditCatalog('operations')).toBe(true);
    expect(canPublishCatalog('operations')).toBe(true);
    expect(canPublishCatalog('super_admin')).toBe(true);
  });

  it('keeps support and read-only staff out of publishing', () => {
    expect(canEditCatalog('support')).toBe(false);
    expect(canPublishCatalog('support')).toBe(false);
    expect(canEditCatalog('read_only')).toBe(false);
    expect(canPublishCatalog('read_only')).toBe(false);
  });
});

describe('catalog draft helpers', () => {
  it('replaces a category with the same slug and adds a new one', () => {
    const events = eventsSeed();
    const renamed = { ...events, category_name: 'Events Lagos' };
    const replaced = replaceCategory([events], renamed);
    expect(replaced).toHaveLength(1);
    expect(replaced[0]?.category_name).toBe('Events Lagos');

    const added = replaceCategory([events], { ...events, category_slug: 'brand-new' });
    expect(added.map((item) => item.category_slug)).toEqual(['events', 'brand-new']);
  });

  it('archives a service instead of deleting it', () => {
    const events = eventsSeed();
    const serviceSlug = events.services[0]!.slug;
    const archived = archiveService(events, serviceSlug);
    expect(archived.ok).toBe(true);
    if (!archived.ok) return;
    expect(archived.category.services.find((service) => service.slug === serviceSlug)?.status).toBe('archived');
    expect(archived.category.services).toHaveLength(events.services.length);
  });

  it('refuses to archive a service that is not in the category', () => {
    const result = archiveService(eventsSeed(), 'not-a-service');
    expect(result.ok).toBe(false);
  });

  it('adds a search word once, and ignores a repeat in any case', () => {
    const events = eventsSeed();
    const serviceSlug = events.services[0]!.slug;
    const added = addServiceAlias(events, serviceSlug, 'Party Decor', 'pcm');
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const service = added.category.services.find((item) => item.slug === serviceSlug);
    expect(service?.aliases.at(-1)).toEqual({ alias: 'Party Decor', language: 'pcm' });

    const again = addServiceAlias(added.category, serviceSlug, 'party decor');
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.category.services.find((item) => item.slug === serviceSlug)?.aliases).toEqual(service?.aliases);
  });

  it('rejects an empty search word', () => {
    const events = eventsSeed();
    expect(addServiceAlias(events, events.services[0]!.slug, '   ').ok).toBe(false);
  });

  it('reports unsaved categories by comparing with the saved copy', () => {
    const events = eventsSeed();
    const tutors = findCatalogSeedBySlug('tutors')!;
    const saved = savedSnapshots([events, tutors]);
    const edited = { ...events, category_name: 'Events Lagos' };
    expect(unsavedSlugs([edited, tutors], saved)).toEqual(['events']);
    expect(unsavedSlugs([events, tutors], saved)).toEqual([]);
  });

  it('round-trips a JSON export and rejects a file without categories', () => {
    const events = eventsSeed();
    const parsed = parseCatalogJson(exportCatalogJson([events]));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.categories.map((item) => item.category_slug)).toEqual(['events']);

    expect(parseCatalogJson('{"nope": true}').ok).toBe(false);
    expect(parseCatalogJson('not json').ok).toBe(false);
  });
});
