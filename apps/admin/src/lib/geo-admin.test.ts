import { describe, expect, it } from 'vitest';
import { listLocationsForState } from '@askalert/geo';
import {
  builtInGeoDraft,
  exportGeoCsv,
  geoDraftFromLegacyNodes,
  importGeoCsv,
  mergeGeoAdminNodes,
  setCategoryActivation,
} from './geo-admin';
import { canEditGeography, canPublishGeography } from './roles';

describe('geography admin roles', () => {
  it('lets operations and super admin edit and publish', () => {
    expect(canEditGeography('operations')).toBe(true);
    expect(canPublishGeography('operations')).toBe(true);
    expect(canPublishGeography('super_admin')).toBe(true);
  });

  it('keeps read-only staff from publishing', () => {
    expect(canPublishGeography('read_only')).toBe(false);
    expect(canEditGeography('support')).toBe(false);
  });
});

describe('geography draft helpers', () => {
  it('merges locations and keeps a redirect from the old slug', () => {
    const draft = builtInGeoDraft();
    const locations = listLocationsForState('lagos', draft.nodes, { includeStatewide: false });
    const source = locations.find((node) => node.slug === 'oniru');
    const target = locations.find((node) => node.slug === 'victoria-island');
    expect(source && target).toBeTruthy();

    const merged = mergeGeoAdminNodes(draft, source!.id, target!.id);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.draft.nodes.some((node) => node.slug === 'oniru')).toBe(false);
    expect(merged.draft.redirects[0]?.fromSlug).toBe('oniru');
    expect(merged.draft.redirects[0]?.toSlug).toBe('victoria-island');
  });

  it('round-trips CSV without losing places', () => {
    const draft = builtInGeoDraft();
    const imported = importGeoCsv(draft, exportGeoCsv(draft));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.draft.nodes.map((node) => node.slug).sort()).toEqual(draft.nodes.map((node) => node.slug).sort());
  });

  it('rejects a CSV with no places in it', () => {
    const draft = builtInGeoDraft();
    const header = exportGeoCsv(draft).split('\n')[0] ?? '';
    expect(importGeoCsv(draft, header).ok).toBe(false);
  });

  it('keeps category activation per category slug', () => {
    const draft = setCategoryActivation(builtInGeoDraft(), 'shortlets', ['lekki', 'ajah']);
    expect(draft.categoryActivation.shortlets).toEqual(['lekki', 'ajah']);
    expect(setCategoryActivation(draft, 'shortlets', []).categoryActivation.shortlets).toEqual([]);
  });

  it('turns a saved browser draft into a draft without activation', () => {
    const legacy = builtInGeoDraft().nodes;
    const result = geoDraftFromLegacyNodes(legacy);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft.categoryActivation).toEqual({});
    expect(result.draft.nodes.length).toBe(legacy.length);
  });
});
