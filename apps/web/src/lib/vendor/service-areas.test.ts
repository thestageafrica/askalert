import { describe, expect, it } from 'vitest';
import { listGeoSeedNodes, listLocationsForState } from '@askalert/geo';
import { addArea, removeArea, suggestAreas, underAreaLimit, vendorState } from './service-areas';
import { saveProblem } from './vendor-remote';

const nodes = listGeoSeedNodes();
const lagos = listLocationsForState('lagos', nodes, { includeStatewide: false });
const [a, b, c, d] = lagos.map((n) => n.slug) as [string, string, string, string];
const caps = { maxCoverageLocations: 3, allowStatewide: true, maxStates: 1 };

describe('the service areas editor', () => {
  it('picking one area never replaces the others', () => {
    const saved = [a, b];
    const next = addArea(saved, c, nodes, caps);
    expect(next).toEqual({ ok: true, slugs: [a, b, c] });
    expect(saved).toEqual([a, b]);
  });

  it('keeps a saved area that is no longer in our list', () => {
    expect(addArea(['old-place', a], b, nodes, caps)).toEqual({ ok: true, slugs: ['old-place', a, b] });
  });

  it('takes away only the one that was tapped', () => {
    expect(removeArea([a, b, c], b)).toEqual([a, c]);
  });

  it('adds a place once, whichever name it has', () => {
    const node = lagos[0]!;
    expect(addArea([node.slug], node.id, nodes, caps)).toEqual({ ok: true, slugs: [node.slug] });
  });

  it('stops at the plan limit and changes nothing', () => {
    expect(addArea([a, b, c], d, nodes, caps)).toMatchObject({ ok: false, error: expect.stringContaining('up to 3 areas') });
  });

  it('asks before "All of Lagos" takes the place of single areas', () => {
    const all = listLocationsForState('lagos', nodes).find((n) => n.isStatewide);
    expect(all).toBeDefined();
    const asked = addArea([a, b], all!.slug, nodes, caps);
    expect(asked).toMatchObject({ ok: false, coversAll: all!.name, slugs: [all!.slug] });
    expect(addArea([all!.slug], a, nodes, caps)).toMatchObject({ ok: false, error: expect.stringContaining('already cover all') });
    expect(addArea([], all!.slug, nodes, { ...caps, allowStatewide: false })).toMatchObject({ ok: false, error: expect.stringContaining('not in your plan') });
  });

  it('offers areas that are not picked yet, and finds one by name', () => {
    expect(suggestAreas([a], '', nodes, caps).map((n) => n.slug)).not.toContain(a);
    expect(suggestAreas([], 'lekki', nodes, caps).length).toBeGreaterThan(0);
  });

  it('reads the state from the saved areas, and has none without them', () => {
    expect(vendorState([a], nodes)).toBe('Lagos');
    expect(vendorState([], nodes)).toBeNull();
  });
});

describe("the server's limit", () => {
  it('lowers the plan number, never raises it, and waits until it is known', () => {
    expect(underAreaLimit({ ...caps, maxCoverageLocations: 15 }, 5).maxCoverageLocations).toBe(5);
    expect(underAreaLimit(caps, 15)).toBe(caps);
    expect(underAreaLimit(caps, null)).toBe(caps);
  });
  it('says how many are allowed when the server refuses', () => {
    expect(saveProblem('too_many_service_areas: 5')).toBe('You can have up to 5 service areas. Remove some, then save again.');
    expect(saveProblem('fetch failed')).toContain('Check your connection');
  });
});
