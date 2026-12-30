import { listGeoSeedNodes } from '@askalert/geo';
import { describe, expect, it } from 'vitest';
import { askFlowHref, firstWord, loadAskVendor, offeredServices, offersAll, placesFor, worksIn } from './ask-vendor';
import { treeFor } from './request-plan';
import { findCatalogSeedBySlug } from '@askalert/catalog';
import { softMarks, sortSaved, type VendorCardData } from './vendor-cards';

const nodes = listGeoSeedNodes();
const lekki = nodes.find((n) => n.slug === 'lekki-phase-1')!;

describe('asking one vendor', () => {
  it('lists only what they offer, and nothing that cannot be requested', () => {
    expect(offeredServices({ 'home-care': ['ac-servicing'], events: [], nowhere: ['x'] })).toEqual([{ slug: 'home-care', name: 'Home care', services: [{ slug: 'ac-servicing', name: 'AC servicing' }] }]);
    expect(offeredServices({ 'home-care': null })[0]!.services.length).toBeGreaterThan(3);
    expect(offeredServices({ 'home-care': ['gone'] })).toEqual([]);
    expect(offeredServices({})).toEqual([]);
  });
  it('narrows the request steps to those services', () => {
    const tree = treeFor(findCatalogSeedBySlug('home-care')!, ['ac-servicing']);
    expect(tree.types.length).toBeGreaterThan(0);
    expect(new Set(tree.types.flatMap((t) => t.services.map((s) => s.slug)))).toEqual(new Set(['ac-servicing']));
  });
  it('knows whether they do all of it', () => {
    expect(offersAll({ events: ['dj'] }, 'events', ['dj'])).toBe(true);
    expect(offersAll({ events: ['dj'] }, 'events', ['dj', 'catering'])).toBe(false);
    expect(offersAll({ events: null }, 'events', ['catering'])).toBe(true);
    expect(offersAll({ events: null }, 'tutors', [])).toBe(false);
    expect(offersAll(undefined, 'events', [])).toBe(false);
  });
  it('keeps to the places they work in, with the way down to them', () => {
    const near = placesFor(['lagos:lekki-phase-1'], nodes);
    expect(near.map((n) => n.slug)).toContain('lagos');
    expect(near.length).toBeLessThan(nodes.length / 2);
    expect(worksIn(['lagos:lekki-phase-1'], lekki.slug, nodes)).toBe(true);
    expect(worksIn(['lekki'], lekki.slug, nodes)).toBe(true);
    expect(worksIn(['lagos:lekki-phase-1'], 'lagos', nodes)).toBe(false);
    expect(worksIn(['fct'], lekki.slug, nodes)).toBe(false);
    expect(placesFor(['nowhere'], nodes)).toEqual([]);
  });
  it('names the button by the first word, and never asks the server about a wrong id', async () => {
    expect([firstWord('Iconberg Enterprises'), firstWord(' Ade, Sons & Co'), firstWord('')]).toEqual(['Iconberg', 'Ade', 'this vendor']);
    expect(askFlowHref('v', 'home-care', 'ac-servicing')).toBe('/app/new/home-care/?ask=v&linked=ac-servicing');
    expect(await loadAskVendor('nope')).toMatchObject({ open: false });
  });
});

describe('saved vendors', () => {
  const card = (vendor_id: string, average: number | null, reply_minutes: number | null) => ({ vendor_id, rating: { average }, reply_minutes }) as VendorCardData;
  it('sorts, with what is not known yet last', () => {
    const cards = [card('a', null, 30), card('b', 4.9, null), card('c', 4.1, 5)];
    expect(sortSaved(cards, 'recent').map((c) => c.vendor_id)).toEqual(['a', 'b', 'c']);
    expect(sortSaved(cards, 'rating').map((c) => c.vendor_id)).toEqual(['b', 'c', 'a']);
    expect(sortSaved(cards, 'reply').map((c) => c.vendor_id)).toEqual(['c', 'a', 'b']);
  });
  it('shows a hidden number as dots', () => {
    expect(softMarks('Deep Cleaning for Lekki Auto Limited [number hidden]')).toBe('Deep Cleaning for Lekki Auto Limited •••');
    expect(softMarks('[hidden] or [email hidden]')).toBe('••• or •••');
  });
});
