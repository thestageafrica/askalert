import { z } from 'zod';
import type { GeoRedirect } from './merge-nodes';
import { geoSeedSchema, type GeoNode } from './schemas';
import { ensureStatewideNodes } from './tree';

/**
 * The geography every surface reads (Prompt 80). It starts as the built-in seed (version 0)
 * and is replaced by the published snapshot from Supabase.
 */
export type ActiveGeo = {
  /** Published geography version. 0 means the built-in seed is in use. */
  version: number;
  nodes: readonly GeoNode[];
  redirects: readonly GeoRedirect[];
  /** Category slug -> location slugs where it is switched on. A missing category means everywhere. */
  categoryActivation: Readonly<Record<string, readonly string[]>>;
};

let active: ActiveGeo | null = null;
const listeners = new Set<() => void>();

export function setActiveGeo(next: ActiveGeo | null): void {
  if (active?.version === next?.version && active?.nodes === next?.nodes) return;
  active = next;
  for (const listener of listeners) listener();
}

export function getActiveGeo(): ActiveGeo | null {
  return active;
}

/** Version the surface currently sees. 0 means the built-in seed. */
export function getActiveGeoVersion(): number {
  return active?.version ?? 0;
}

export function subscribeActiveGeo(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True when the category is switched on for this location (or has no restriction). */
export function isLocationActiveForCategory(categorySlug: string, locationSlug: string): boolean {
  const slugs = active?.categoryActivation[categorySlug];
  if (!slugs || slugs.length === 0) return true;
  return slugs.includes(locationSlug);
}

const redirectSchema = z
  .object({
    fromSlug: z.string().min(1),
    toSlug: z.string().min(1),
    fromId: z.string().min(1),
    toId: z.string().min(1),
  })
  .strict();

const publishedGeoSchema = z.object({
  version: z.number().int().positive(),
  published_at: z.string().nullable().optional(),
  nodes: z.array(z.unknown()),
  redirects: z.array(redirectSchema).default([]),
  category_activation: z.record(z.array(z.string())).default({}),
});

export type PublishedGeo = ActiveGeo & { publishedAt: string | null };

/**
 * Parses the payload from `geo_get_published` / `geo_get_version`.
 * Returns null when nothing is published or the nodes are invalid, so the caller keeps
 * the last good snapshot.
 */
export function parsePublishedGeo(payload: unknown): PublishedGeo | null {
  const parsed = publishedGeoSchema.safeParse(payload);
  if (!parsed.success) return null;
  const seed = geoSeedSchema.safeParse({ version: parsed.data.version, nodes: parsed.data.nodes });
  if (!seed.success) return null;
  return {
    version: parsed.data.version,
    publishedAt: parsed.data.published_at ?? null,
    nodes: ensureStatewideNodes(seed.data.nodes),
    redirects: parsed.data.redirects,
    categoryActivation: parsed.data.category_activation,
  };
}
