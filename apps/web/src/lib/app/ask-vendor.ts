/** "Ask <vendor>": a request started with one vendor already chosen. */
import { findCatalogSeedBySlug, isServiceOffered } from '@askalert/catalog';
import type { GeoNode } from '@askalert/geo';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';
import { offersSchema, type Offers } from './vendor-cards';

const vendorSchema = z.object({ open: z.boolean(), name: z.string().default(''), offers: offersSchema.default({}), areas: z.array(z.string()).default([]) });
export type AskVendor = z.infer<typeof vendorSchema> & { id: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const call = async (name: string, args: Record<string, unknown>) =>
  (await (authClient() as unknown as SupabaseClient | null)?.rpc(name, args)) ?? { data: null, error: { message: 'offline' } };

/** A vendor who is paused, blocked or unknown reads the same: not open. Null when nothing could be asked. */
export async function loadAskVendor(id: string): Promise<AskVendor | null> {
  if (!UUID.test(id)) return { id: '', open: false, name: '', offers: {}, areas: [] };
  const { data, error } = await call('my_ask_vendor', { p_vendor: id });
  const parsed = vendorSchema.safeParse(data);
  return error || !parsed.success ? null : { id, ...parsed.data };
}

const openedSchema = z.object({ matched: z.number().int(), opened_at: z.string() });
/** "Send to more vendors". */
export async function openRequest(requestId: string): Promise<{ ok: true; matched: number; openedAt: string } | { ok: false; error: string }> {
  const { data, error } = await call('buyer_open_request', { p_request: requestId });
  const parsed = openedSchema.safeParse(data);
  if (error || !parsed.success) {
    return { ok: false, error: error?.message.includes('not_reopenable') ? 'This request has ended, so it cannot be sent to more vendors.' : 'It was not sent. Check your connection and try again.' };
  }
  return { ok: true, matched: parsed.data.matched, openedAt: parsed.data.opened_at };
}

export const firstWord = (name: string): string => name.trim().split(/\s+/)[0]?.replace(/[,.;:]+$/, '') || 'this vendor';
export const askHref = (vendorId: string): string => `/app/ask/?v=${encodeURIComponent(vendorId)}`;
export const askFlowHref = (vendorId: string, category: string, service: string): string =>
  `/app/new/${category}/?ask=${encodeURIComponent(vendorId)}&linked=${encodeURIComponent(service)}`;
export const sendToHref = (requestId: string): string => `/app/saved/?request=${encodeURIComponent(requestId)}`;

export type OfferedCategory = { slug: string; name: string; services: Array<{ slug: string; name: string }> };

/** The categories and services of this vendor that can be requested today, as the catalog names them. */
export function offeredServices(offers: Offers): OfferedCategory[] {
  return Object.entries(offers).flatMap(([slug, list]) => {
    const seed = findCatalogSeedBySlug(slug);
    if (!seed || (seed.status !== 'live' && seed.status !== 'pilot')) return [];
    const services = seed.services
      .filter((s) => s.status === 'active' && isServiceOffered(seed.category_slug, s.slug) && (!list || list.includes(s.slug)))
      .map((s) => ({ slug: s.slug, name: s.name }));
    return services.length > 0 ? [{ slug: seed.category_slug, name: seed.category_name, services }] : [];
  });
}

/** Does this vendor do every one of these services? */
export function offersAll(offers: Offers | undefined, category: string, services: readonly string[]): boolean {
  const list = offers?.[category];
  if (list === undefined) return false;
  return list === null || services.every((s) => list.includes(s));
}

const plain = (slug: string) => slug.replace(/^[a-z-]+:/, '');

/** The places a vendor works in, with the state and city above them so they can be found in the list. */
export function placesFor(areas: readonly string[], nodes: readonly GeoNode[]): GeoNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const named = new Set(areas.map(plain));
  // A statewide area stands for its state.
  const covers = new Set(nodes.filter((n) => named.has(n.slug)).flatMap((n) => (n.isStatewide && n.parentId ? [n.id, n.parentId] : [n.id])));
  const keep = new Set<string>();
  for (const node of nodes) {
    const line: GeoNode[] = [];
    for (let at: GeoNode | undefined = node, i = 0; at && i < 8; i += 1) {
      line.push(at);
      at = at.parentId ? byId.get(at.parentId) : undefined;
    }
    if (line.some((n) => covers.has(n.id))) for (const n of line) keep.add(n.id);
  }
  return nodes.filter((n) => keep.has(n.id));
}

/** Is this place inside the areas? Not true for a state that only holds one of them. */
export function worksIn(areas: readonly string[], place: string, nodes: readonly GeoNode[]): boolean {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const named = new Set(areas.map(plain));
  const covers = new Set(nodes.filter((n) => named.has(n.slug)).flatMap((n) => (n.isStatewide && n.parentId ? [n.id, n.parentId] : [n.id])));
  for (let at = nodes.find((n) => n.slug === plain(place)), i = 0; at && i < 8; i += 1) {
    if (covers.has(at.id)) return true;
    at = at.parentId ? byId.get(at.parentId) : undefined;
  }
  return named.has(plain(place));
}
