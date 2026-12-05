import { getActiveGeo } from '../active-geo';
import { geoNodesToCsv } from '../csv';
import { geoSeedSchema, type GeoNode, type GeoSeed } from '../schemas';
import { ensureStatewideNodes } from '../tree';
import nigeriaSeed from './nigeria.json' with { type: 'json' };

export function loadNigeriaGeoSeed(): GeoSeed {
  const parsed = geoSeedSchema.parse(nigeriaSeed);
  return {
    ...parsed,
    nodes: ensureStatewideNodes(parsed.nodes),
  };
}

/** Built-in seed. Used for local development and as the last resort when nothing is published. */
export function listBuiltInGeoNodes(): readonly GeoNode[] {
  return loadNigeriaGeoSeed().nodes;
}

/** Nodes every surface currently sees: the published snapshot, or the built-in seed. */
export function listGeoSeedNodes(): readonly GeoNode[] {
  return getActiveGeo()?.nodes ?? listBuiltInGeoNodes();
}

/** Admin-friendly CSV export of the Nigeria seed. */
export function nigeriaGeoSeedCsv(): string {
  return geoNodesToCsv(listGeoSeedNodes());
}
