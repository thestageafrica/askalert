import { buildSnapshotFromSeed, findCatalogSeedBySlug, resolveCatalogTree } from '@askalert/catalog';
import { describe, expect, it } from 'vitest';
import { mergeBuyerCategories } from '../buyer-categories';
import {
  buildServiceIndex,
  categorySlugsWithMatch,
  draftFromServicePrefill,
  groupServices,
  matchingServiceNames,
  readServicePrefill,
  searchFromSpeech,
  searchServices,
  startRequestHref,
} from './service-search';

const entries = buildServiceIndex(mergeBuyerCategories([]));

describe('service search', () => {
  it('lists Home care when the buyer types AC', () => {
    expect(categorySlugsWithMatch(entries, 'AC').has('home-care')).toBe(true);
    expect(searchServices(entries, 'AC').map((row) => row.serviceName)).toEqual(
      expect.arrayContaining(['AC repair', 'AC servicing']),
    );
  });

  it('finds AC repair for "AC Repairs"', () => {
    const names = searchServices(entries, 'AC Repairs').map((row) => row.serviceName);
    expect(names[0]).toBe('AC repair');
    expect(names).not.toContain('Laundry');
  });

  it('matches aliases, including Pidgin', () => {
    expect(searchServices(entries, 'plumber').map((row) => row.serviceSlug)).toContain(
      searchServices(entries, 'plumbing')[0]?.serviceSlug,
    );
    expect(searchServices(entries, 'wash clothes').map((row) => row.serviceName)).toContain(
      'Laundry',
    );
  });

  it('does not treat a short word as the start of a longer one', () => {
    const names = searchServices(entries, 'AC').map((row) => row.serviceName.toLowerCase());
    expect(names.some((name) => name.startsWith('acc'))).toBe(false);
  });

  it('returns every service for an empty search and none for nonsense', () => {
    expect(searchServices(entries, '  ')).toHaveLength(entries.length);
    expect(searchServices(entries, 'zzzzqq')).toHaveLength(0);
  });

  it('lets a category name list all its services', () => {
    const homeCare = entries.filter((row) => row.categorySlug === 'home-care');
    expect(searchServices(entries, 'home care').length).toBeGreaterThanOrEqual(homeCare.length);
  });

  it('names the best matches for a category tile', () => {
    expect(matchingServiceNames(entries, 'ac', 'home-care', 2)).toHaveLength(2);
    expect(matchingServiceNames(entries, 'ac', 'events', 2)).toEqual([]);
  });

  it('skips categories that are not live or are hidden from buyers', () => {
    const slugs = new Set(entries.map((row) => row.categorySlug));
    expect(slugs.has('car-hire')).toBe(false);
    const none = buildServiceIndex([{ slug: 'home-care', name: 'Home care', status: 'draft' }]);
    expect(none).toHaveLength(0);
  });

  it('groups by category and builds a prefilled request link', () => {
    const groups = groupServices(entries);
    expect(groups.length).toBeGreaterThan(1);
    const entry = entries.find((row) => row.serviceName === 'AC repair');
    expect(entry).toBeDefined();
    const href = startRequestHref(entry!);
    expect(href.startsWith('/app/new/home-care/?')).toBe(true);
    expect(href).toContain(`service=${entry!.serviceSlug}`);
  });
});

describe('readServicePrefill', () => {
  const seed = findCatalogSeedBySlug('home-care');
  const tree = seed ? resolveCatalogTree(buildSnapshotFromSeed(seed)) : null;
  const entry = entries.find((row) => row.serviceName === 'AC repair');

  it('accepts a real type and service pair', () => {
    const result = readServicePrefill(
      `?type=${entry!.typeSlug}&service=${entry!.serviceSlug}`,
      tree,
    );
    expect(result?.serviceSlug).toBe(entry!.serviceSlug);
    expect(result?.quantity).toBeGreaterThan(0);
  });

  it('opens the request on step 2 with the type and service picked', () => {
    const prefill = readServicePrefill(
      `?type=${entry!.typeSlug}&service=${entry!.serviceSlug}`,
      tree,
    )!;
    const draft = draftFromServicePrefill('home-care', prefill);
    expect(draft.currentStep).toBe('type');
    expect(draft.typeSlug).toBe(entry!.typeSlug);
    expect(draft.items.map((item) => item.serviceSlug)).toEqual([entry!.serviceSlug]);
  });

  it('ignores unknown or missing values', () => {
    expect(readServicePrefill('?type=nope&service=nope', tree)).toBeNull();
    expect(readServicePrefill('?service=ac-repair', tree)).toBeNull();
    expect(readServicePrefill('', tree)).toBeNull();
    expect(readServicePrefill('?type=a&service=b', null)).toBeNull();
  });
});

describe('a spoken search', () => {
  const entries = buildServiceIndex([{ slug: 'home-care', name: 'Home care', status: 'live' }]);
  it('keeps the words that find something', () => {
    expect(searchServices(entries, 'ac repair').length).toBeGreaterThan(0);
    expect(searchFromSpeech(entries, 'ac repair')).toBe('ac repair');
    expect(searchServices(entries, searchFromSpeech(entries, 'I need someone to repair my AC')).length).toBeGreaterThan(0);
    expect(searchFromSpeech(entries, 'zzz')).toBe('zzz');
  });
});
