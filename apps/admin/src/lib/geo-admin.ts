import type { GeoAdminDraft } from '@askalert/catalog';
import {
  ensureStatewideNodes,
  geoNodeSchema,
  geoNodesFromCsv,
  geoNodesToCsv,
  listBuiltInGeoNodes,
  mergeGeoNodes,
  type GeoNode,
} from '@askalert/geo';
import type { LocalResult } from './catalog-admin';

/**
 * Pure helpers for the geography editor. Nothing here stores anything. Saving, publishing and
 * rollback go through the database functions in `geo-admin-store.tsx`.
 */

/** The built-in places, with no category switched on or off. Used when nothing is saved yet. */
export function builtInGeoDraft(): GeoAdminDraft {
  return {
    nodes: ensureStatewideNodes([...listBuiltInGeoNodes()]),
    redirects: [],
    categoryActivation: {},
  };
}

export function upsertGeoNode(draft: GeoAdminDraft, node: GeoNode): GeoAdminDraft {
  const exists = draft.nodes.some((item) => item.id === node.id);
  const nodes = exists
    ? draft.nodes.map((item) => (item.id === node.id ? node : item))
    : [...draft.nodes, node];
  return { ...draft, nodes: ensureStatewideNodes(nodes) };
}

/** Archives a place. Statewide places stay active. */
export function archiveGeoNode(draft: GeoAdminDraft, nodeId: string): LocalResult<{ draft: GeoAdminDraft }> {
  const node = draft.nodes.find((item) => item.id === nodeId);
  if (!node) return { ok: false, error: 'Location not found.' };
  if (node.isStatewide) return { ok: false, error: 'Statewide places stay active.' };
  return { ok: true, draft: upsertGeoNode(draft, { ...node, status: 'archived' }) };
}

/** Merges one place into another and keeps a redirect from the old slug. */
export function mergeGeoAdminNodes(
  draft: GeoAdminDraft,
  sourceId: string,
  targetId: string,
): LocalResult<{ draft: GeoAdminDraft }> {
  try {
    const result = mergeGeoNodes(draft.nodes, sourceId, targetId);
    return {
      ok: true,
      draft: {
        ...draft,
        nodes: ensureStatewideNodes(result.nodes),
        redirects: [result.redirect, ...draft.redirects],
      },
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Merge failed.' };
  }
}

export function setCategoryActivation(
  draft: GeoAdminDraft,
  categorySlug: string,
  locationSlugs: string[],
): GeoAdminDraft {
  return {
    ...draft,
    categoryActivation: { ...draft.categoryActivation, [categorySlug]: locationSlugs },
  };
}

/** Replaces the places with the ones in the CSV. Redirects and activation stay. */
export function importGeoCsv(draft: GeoAdminDraft, csv: string): LocalResult<{ draft: GeoAdminDraft }> {
  try {
    const imported = geoNodesFromCsv(csv);
    if (imported.length === 0) return { ok: false, error: 'The CSV has no locations in it.' };
    return { ok: true, draft: { ...draft, nodes: ensureStatewideNodes(imported) } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'CSV import failed.' };
  }
}

export function exportGeoCsv(draft: GeoAdminDraft): string {
  return geoNodesToCsv(draft.nodes);
}

/** Turns places saved in this browser before Prompt 80 into a draft. Activation is not carried over. */
export function geoDraftFromLegacyNodes(list: readonly unknown[]): LocalResult<{ draft: GeoAdminDraft }> {
  const nodes: GeoNode[] = [];
  for (const item of list) {
    const checked = geoNodeSchema.safeParse(item);
    if (!checked.success) return { ok: false, error: 'A place in the saved browser draft is not valid.' };
    nodes.push(checked.data);
  }
  return {
    ok: true,
    draft: { nodes: ensureStatewideNodes(nodes), redirects: [], categoryActivation: {} },
  };
}
