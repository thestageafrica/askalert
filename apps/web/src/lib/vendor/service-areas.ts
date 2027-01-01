/** The vendor's list of service areas: one change at a time, and every other area stays. */
import { areaDisplayName } from '@askalert/db';
import { buildGeoLookup, findNode, listLocationsForState, listStates, stateForNode, type CoveragePlanCaps, type GeoNode } from '@askalert/geo';

/** The plan's limits, never above what the server accepts. Null while the server's number is not known. */
export const underAreaLimit = (caps: CoveragePlanCaps, most: number | null): CoveragePlanCaps => (most === null || caps.maxCoverageLocations <= most ? caps : { ...caps, maxCoverageLocations: most });

export type AreaChange = { ok: true; slugs: string[] } | { ok: false; error: string } | { ok: false; coversAll: string; slugs: string[] };

/** The same place under its id and its slug is one place. A saved area the list no longer knows is kept as it is. */
const same = (nodes: readonly GeoNode[]) => {
  const lookup = buildGeoLookup(nodes);
  const key = (slug: string) => findNode(lookup, slug)?.id ?? slug;
  return { lookup, key };
};

export function addArea(saved: readonly string[], slug: string, nodes: readonly GeoNode[], caps: CoveragePlanCaps): AreaChange {
  const { lookup, key } = same(nodes);
  const node = findNode(lookup, slug);
  if (!node) return { ok: false, error: 'That area is not in our list.' };
  if (saved.some((s) => key(s) === node.id)) return { ok: true, slugs: [...saved] };
  const stateOf = (s: string) => { const found = findNode(lookup, s); return found ? stateForNode(found, lookup) : undefined; };
  const state = stateForNode(node, lookup);
  const inState = saved.filter((s) => state !== undefined && stateOf(s)?.id === state.id);
  if (node.isStatewide) {
    if (!caps.allowStatewide) return { ok: false, error: 'Covering a whole state is not in your plan.' };
    // One choice that stands for the others: it is asked about first, never done by itself.
    if (inState.length > 0) return { ok: false, coversAll: node.name, slugs: [...saved.filter((s) => !inState.includes(s)), node.slug] };
  } else if (inState.some((s) => findNode(lookup, s)?.isStatewide)) {
    return { ok: false, error: `You already cover all of ${state?.name ?? 'this state'}.` };
  }
  if (saved.length >= caps.maxCoverageLocations) return { ok: false, error: `You can have up to ${caps.maxCoverageLocations} ${caps.maxCoverageLocations === 1 ? 'area' : 'areas'}. Remove one to add another.` };
  const states = new Set(saved.map((s) => stateOf(s)?.id).filter(Boolean));
  if (state && !states.has(state.id) && states.size >= caps.maxStates) return { ok: false, error: `Your plan allows up to ${caps.maxStates} ${caps.maxStates === 1 ? 'state' : 'states'}.` };
  return { ok: true, slugs: [...saved, node.slug] };
}

/** The name of a saved area. One our list no longer knows is shown in plain words, not as a code. */
export const areaName = (slug: string, nodes: readonly GeoNode[]): string => findNode(nodes, slug)?.name ?? areaDisplayName(slug).replace(/^.*:/, '').replace(/-/g, ' ');

export const removeArea = (saved: readonly string[], slug: string): string[] => saved.filter((s) => s !== slug);

/** Areas to offer: what was typed, or the first few of the states already covered. */
export function suggestAreas(saved: readonly string[], typed: string, nodes: readonly GeoNode[], caps: CoveragePlanCaps, most = 12): GeoNode[] {
  const { lookup, key } = same(nodes);
  const have = new Set(saved.map(key));
  const word = typed.trim().toLowerCase();
  const covered = new Set(saved.map((s) => { const n = findNode(lookup, s); return n ? stateForNode(n, lookup)?.slug : undefined; }));
  const states = listStates(nodes);
  const first = states.filter((s) => covered.has(s.slug));
  const from = word ? states : first.length ? first : states.slice(0, 1);
  return from.flatMap((s) => listLocationsForState(s.slug, nodes, { includeStatewide: caps.allowStatewide }))
    .filter((n) => !have.has(n.id) && (!word || n.name.toLowerCase().includes(word) || n.aliases.some((a) => a.toLowerCase().includes(word))))
    .slice(0, most);
}

/** The state of the first area that has one. Null when nothing saved says where the vendor works. */
export function vendorState(saved: readonly string[], nodes: readonly GeoNode[]): string | null {
  const { lookup } = same(nodes);
  for (const slug of saved) {
    const node = findNode(lookup, slug);
    const state = node ? stateForNode(node, lookup) : undefined;
    if (state) return state.name;
  }
  return null;
}
