import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getActiveGeoVersion,
  isLocationActiveForCategory,
  parsePublishedGeo,
  setActiveGeo,
  subscribeActiveGeo,
} from './active-geo';
import { listBuiltInGeoNodes, listGeoSeedNodes } from './seeds/index';

afterEach(() => {
  setActiveGeo(null);
});

describe('active geography', () => {
  it('uses the built-in seed until a snapshot is set, then switches and reverts', () => {
    expect(getActiveGeoVersion()).toBe(0);
    const builtIn = listBuiltInGeoNodes();
    const trimmed = builtIn.slice(0, 5);
    setActiveGeo({ version: 3, nodes: trimmed, redirects: [], categoryActivation: {} });
    expect(getActiveGeoVersion()).toBe(3);
    expect(listGeoSeedNodes()).toBe(trimmed);
    setActiveGeo(null);
    expect(getActiveGeoVersion()).toBe(0);
    expect(listGeoSeedNodes().length).toBe(builtIn.length);
  });

  it('tells listeners only when the version changes', () => {
    const listener = vi.fn();
    const stop = subscribeActiveGeo(listener);
    const nodes = listBuiltInGeoNodes();
    setActiveGeo({ version: 2, nodes, redirects: [], categoryActivation: {} });
    setActiveGeo({ version: 2, nodes, redirects: [], categoryActivation: {} });
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it('switches a category on only where activation says so', () => {
    expect(isLocationActiveForCategory('events', 'lekki-phase-1')).toBe(true);
    setActiveGeo({
      version: 2,
      nodes: listBuiltInGeoNodes(),
      redirects: [],
      categoryActivation: { events: ['lekki-phase-1'], tutors: [] },
    });
    expect(isLocationActiveForCategory('events', 'lekki-phase-1')).toBe(true);
    expect(isLocationActiveForCategory('events', 'ajah')).toBe(false);
    expect(isLocationActiveForCategory('tutors', 'ajah')).toBe(true);
    expect(isLocationActiveForCategory('shortlets', 'ajah')).toBe(true);
  });
});

describe('parsePublishedGeo', () => {
  const nodes = listBuiltInGeoNodes();

  it('accepts a published snapshot and keeps activation and redirects', () => {
    const parsed = parsePublishedGeo({
      version: 4,
      published_at: '2026-12-04T10:00:00Z',
      nodes,
      redirects: [{ fromSlug: 'a', toSlug: 'b', fromId: 'ida', toId: 'idb' }],
      category_activation: { events: ['lekki-phase-1'] },
    });
    expect(parsed?.version).toBe(4);
    expect(parsed?.redirects).toHaveLength(1);
    expect(parsed?.categoryActivation.events).toEqual(['lekki-phase-1']);
    expect(parsed?.nodes.length).toBeGreaterThanOrEqual(nodes.length);
  });

  it('returns null for nothing published, a wrong payload, or broken nodes', () => {
    expect(parsePublishedGeo(null)).toBeNull();
    expect(parsePublishedGeo({ version: 0, nodes })).toBeNull();
    expect(parsePublishedGeo({ version: 2, nodes: [{ slug: 'x' }] })).toBeNull();
  });
});
