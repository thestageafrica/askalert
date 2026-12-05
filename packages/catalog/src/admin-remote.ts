import {
  geoNodeSchema,
  type GeoNode,
  type GeoRedirect,
} from '@askalert/geo';
import { z } from 'zod';
import type { CatalogRpcClient } from './sync';
import type { CatalogCategorySeed } from './schemas';
import { validateCatalogSeed } from './validate-catalog-seed';

/**
 * Admin side of the catalog and geography (Prompt 80). Every call goes through an audited,
 * role-checked database function. Nothing here touches localStorage.
 */

const ERROR_MESSAGES: Readonly<Record<string, string>> = {
  not_authorised: 'Only super admin and operations can change the catalog and areas.',
  change_note_required: 'Add a change note before publishing.',
  nothing_to_publish: 'There is nothing to publish yet. Save a category first.',
  version_not_found: 'That version could not be found.',
  invalid_slug: 'The category slug must be lowercase words joined by dashes.',
  name_required: 'Give the category a name.',
  types_required: 'Add at least one type.',
  services_required: 'Add at least one service.',
  invalid_status: 'Pick a status: draft, pilot, live, paused or archived.',
  redirect_required: 'An archived category needs a redirect slug.',
  category_too_large: 'That category is too large to save.',
  categories_required: 'There are no categories to import.',
  too_many_categories: 'That import has too many categories.',
  nodes_required: 'The geography needs a list of places.',
  nodes_count_invalid: 'The geography must have between 1 and 6000 places.',
  node_invalid: 'A place has a bad slug, name, level or status.',
  duplicate_slug: 'Two places share the same slug.',
  duplicate_id: 'Two places share the same id.',
  missing_parent: 'A place points to a parent that does not exist.',
  geography_too_large: 'That geography is too large to save.',
};

export function catalogAdminErrorMessage(raw: string | null | undefined): string {
  const text = (raw ?? '').trim();
  const code = Object.keys(ERROR_MESSAGES).find((key) => text.includes(key));
  if (code) return ERROR_MESSAGES[code] ?? text;
  if (/permission denied|not_signed_in/i.test(text)) return 'Sign in as an admin to continue.';
  return text || 'Something went wrong. Try again.';
}

export type AdminResult<T> = ({ ok: true } & T) | { ok: false; error: string };

async function call(
  client: CatalogRpcClient,
  fn: string,
  args?: Record<string, unknown>,
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    const result = await client.rpc(fn, args);
    if (result.error) return { ok: false, error: catalogAdminErrorMessage(result.error.message) };
    return { ok: true, data: result.data };
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection.' };
  }
}

// -- Catalog state ---------------------------------------------------------------------------

const versionRowSchema = z.object({
  version: z.number().int(),
  published_at: z.string().nullable(),
  published_by: z.string().nullable(),
  change_note: z.string().default(''),
});

const catalogStateSchema = z.object({
  published_version: z.number().int(),
  drafts: z.array(z.unknown()),
  versions: z.array(versionRowSchema.extend({ category_count: z.number().int().default(0) })),
  gaps: z.array(
    z.object({
      id: z.string(),
      term: z.string(),
      hit_count: z.number().int(),
      last_seen_at: z.string(),
      suggestions: z.unknown().optional(),
    }),
  ),
});

export type CatalogAdminVersion = {
  version: number;
  publishedAt: string | null;
  publishedBy: string | null;
  changeNote: string;
  categoryCount: number;
};

export type CatalogAdminGap = {
  id: string;
  term: string;
  hitCount: number;
  lastSeenAt: string;
};

export type CatalogAdminState = {
  publishedVersion: number;
  drafts: CatalogCategorySeed[];
  /** Drafts the database holds that no longer pass validation. Fix or replace them. */
  invalidDrafts: Array<{ slug: string; errors: string[] }>;
  versions: CatalogAdminVersion[];
  gaps: CatalogAdminGap[];
};

export async function loadCatalogAdminState(
  client: CatalogRpcClient,
): Promise<AdminResult<{ state: CatalogAdminState }>> {
  const result = await call(client, 'admin_catalog_get_state');
  if (!result.ok) return result;
  const parsed = catalogStateSchema.safeParse(result.data);
  if (!parsed.success) return { ok: false, error: 'The catalog data came back in a shape we do not recognise.' };

  const drafts: CatalogCategorySeed[] = [];
  const invalidDrafts: CatalogAdminState['invalidDrafts'] = [];
  for (const raw of parsed.data.drafts) {
    const checked = validateCatalogSeed(raw);
    if (checked.ok && checked.seed) {
      drafts.push(checked.seed);
    } else {
      const slug =
        raw && typeof raw === 'object' && 'category_slug' in raw
          ? String((raw as { category_slug: unknown }).category_slug)
          : 'unknown';
      invalidDrafts.push({ slug, errors: checked.errors });
    }
  }

  return {
    ok: true,
    state: {
      publishedVersion: parsed.data.published_version,
      drafts,
      invalidDrafts,
      versions: parsed.data.versions.map((row) => ({
        version: row.version,
        publishedAt: row.published_at,
        publishedBy: row.published_by,
        changeNote: row.change_note,
        categoryCount: row.category_count,
      })),
      gaps: parsed.data.gaps.map((gap) => ({
        id: gap.id,
        term: gap.term,
        hitCount: gap.hit_count,
        lastSeenAt: gap.last_seen_at,
      })),
    },
  };
}

export async function saveCatalogDraft(
  client: CatalogRpcClient,
  seed: CatalogCategorySeed,
): Promise<AdminResult<Record<never, never>>> {
  const checked = validateCatalogSeed(seed);
  if (!checked.ok || !checked.seed) {
    return { ok: false, error: checked.errors[0] ?? 'Fix the errors in this category first.' };
  }
  const result = await call(client, 'admin_catalog_save_draft', { p_doc: checked.seed });
  return result.ok ? { ok: true } : result;
}

export async function importCatalogDrafts(
  client: CatalogRpcClient,
  seeds: readonly CatalogCategorySeed[],
): Promise<AdminResult<{ imported: number }>> {
  const docs: CatalogCategorySeed[] = [];
  for (const seed of seeds) {
    const checked = validateCatalogSeed(seed);
    if (!checked.ok || !checked.seed) {
      return {
        ok: false,
        error: `${seed.category_slug}: ${checked.errors[0] ?? 'This category is not valid.'}`,
      };
    }
    docs.push(checked.seed);
  }
  const result = await call(client, 'admin_catalog_import_drafts', { p_docs: docs });
  if (!result.ok) return result;
  const imported =
    result.data && typeof result.data === 'object' && 'imported' in result.data
      ? Number((result.data as { imported: unknown }).imported)
      : docs.length;
  return { ok: true, imported };
}

const publishResultSchema = z.object({ version: z.number().int() }).passthrough();

export async function publishCatalog(
  client: CatalogRpcClient,
  changeNote: string,
): Promise<AdminResult<{ version: number }>> {
  const note = changeNote.trim();
  if (!note) return { ok: false, error: catalogAdminErrorMessage('change_note_required') };
  const result = await call(client, 'admin_catalog_publish', { p_change_note: note });
  if (!result.ok) return result;
  const parsed = publishResultSchema.safeParse(result.data);
  return parsed.success ? { ok: true, version: parsed.data.version } : { ok: false, error: 'Publish did not return a version.' };
}

export async function rollbackCatalog(
  client: CatalogRpcClient,
  version: number,
  changeNote?: string,
): Promise<AdminResult<{ version: number }>> {
  const result = await call(client, 'admin_catalog_rollback', {
    p_version: version,
    p_change_note: changeNote?.trim() || null,
  });
  if (!result.ok) return result;
  const parsed = publishResultSchema.safeParse(result.data);
  return parsed.success ? { ok: true, version: parsed.data.version } : { ok: false, error: 'Rollback did not return a version.' };
}

export async function resolveCatalogGap(
  client: CatalogRpcClient,
  gapId: string,
): Promise<AdminResult<Record<never, never>>> {
  const result = await call(client, 'admin_catalog_resolve_gap', { p_gap_id: gapId });
  return result.ok ? { ok: true } : result;
}

// -- Geography state -------------------------------------------------------------------------

const geoDraftSchema = z.object({
  nodes: z.array(geoNodeSchema),
  redirects: z
    .array(
      z.object({
        fromSlug: z.string(),
        toSlug: z.string(),
        fromId: z.string(),
        toId: z.string(),
      }),
    )
    .default([]),
  category_activation: z.record(z.array(z.string())).default({}),
});

const geoStateSchema = z.object({
  published_version: z.number().int(),
  draft: z.unknown().nullable(),
  versions: z.array(versionRowSchema.extend({ node_count: z.number().int().default(0) })),
});

export type GeoAdminDraft = {
  nodes: GeoNode[];
  redirects: GeoRedirect[];
  categoryActivation: Record<string, string[]>;
};

export type GeoAdminVersion = {
  version: number;
  publishedAt: string | null;
  publishedBy: string | null;
  changeNote: string;
  nodeCount: number;
};

export type GeoAdminRemoteState = {
  publishedVersion: number;
  /** Null until someone saves a draft or imports the built-in places. */
  draft: GeoAdminDraft | null;
  versions: GeoAdminVersion[];
};

export async function loadGeoAdminState(
  client: CatalogRpcClient,
): Promise<AdminResult<{ state: GeoAdminRemoteState }>> {
  const result = await call(client, 'admin_geo_get_state');
  if (!result.ok) return result;
  const parsed = geoStateSchema.safeParse(result.data);
  if (!parsed.success) return { ok: false, error: 'The geography data came back in a shape we do not recognise.' };

  let draft: GeoAdminDraft | null = null;
  if (parsed.data.draft) {
    const draftParsed = geoDraftSchema.safeParse(parsed.data.draft);
    if (!draftParsed.success) {
      return { ok: false, error: 'The saved geography draft is not valid. Import the built-in places to replace it.' };
    }
    draft = {
      nodes: draftParsed.data.nodes,
      redirects: draftParsed.data.redirects,
      categoryActivation: draftParsed.data.category_activation,
    };
  }

  return {
    ok: true,
    state: {
      publishedVersion: parsed.data.published_version,
      draft,
      versions: parsed.data.versions.map((row) => ({
        version: row.version,
        publishedAt: row.published_at,
        publishedBy: row.published_by,
        changeNote: row.change_note,
        nodeCount: row.node_count,
      })),
    },
  };
}

export async function saveGeoDraft(
  client: CatalogRpcClient,
  draft: GeoAdminDraft,
): Promise<AdminResult<Record<never, never>>> {
  const result = await call(client, 'admin_geo_save_draft', {
    p_doc: {
      nodes: draft.nodes,
      redirects: draft.redirects,
      category_activation: draft.categoryActivation,
    },
  });
  return result.ok ? { ok: true } : result;
}

export async function publishGeo(
  client: CatalogRpcClient,
  changeNote: string,
): Promise<AdminResult<{ version: number }>> {
  const note = changeNote.trim();
  if (!note) return { ok: false, error: catalogAdminErrorMessage('change_note_required') };
  const result = await call(client, 'admin_geo_publish', { p_change_note: note });
  if (!result.ok) return result;
  const parsed = publishResultSchema.safeParse(result.data);
  return parsed.success ? { ok: true, version: parsed.data.version } : { ok: false, error: 'Publish did not return a version.' };
}

export async function rollbackGeo(
  client: CatalogRpcClient,
  version: number,
  changeNote?: string,
): Promise<AdminResult<{ version: number }>> {
  const result = await call(client, 'admin_geo_rollback', {
    p_version: version,
    p_change_note: changeNote?.trim() || null,
  });
  if (!result.ok) return result;
  const parsed = publishResultSchema.safeParse(result.data);
  return parsed.success ? { ok: true, version: parsed.data.version } : { ok: false, error: 'Rollback did not return a version.' };
}

// -- Health ----------------------------------------------------------------------------------

const healthSchema = z.object({
  catalog_version: z.number().int(),
  geo_version: z.number().int(),
  readiness_gate: z.number().int(),
  gap_count: z.number().int(),
  surfaces: z.array(
    z.object({
      surface: z.string(),
      catalog_version: z.number().int(),
      geo_version: z.number().int(),
      reported_at: z.string(),
      catalog_match: z.boolean(),
      geo_match: z.boolean(),
    }),
  ),
  live_categories: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      approved_vendors: z.number().int(),
      ready: z.boolean(),
    }),
  ),
});

export type CatalogHealth = {
  catalogVersion: number;
  geoVersion: number;
  readinessGate: number;
  gapCount: number;
  surfaces: Array<{
    surface: string;
    catalogVersion: number;
    geoVersion: number;
    reportedAt: string;
    catalogMatch: boolean;
    geoMatch: boolean;
  }>;
  liveCategories: Array<{ slug: string; name: string; approvedVendors: number; ready: boolean }>;
};

export async function loadCatalogHealth(
  client: CatalogRpcClient,
): Promise<AdminResult<{ health: CatalogHealth }>> {
  const result = await call(client, 'admin_catalog_health');
  if (!result.ok) return result;
  const parsed = healthSchema.safeParse(result.data);
  if (!parsed.success) return { ok: false, error: 'The health data came back in a shape we do not recognise.' };
  const data = parsed.data;
  return {
    ok: true,
    health: {
      catalogVersion: data.catalog_version,
      geoVersion: data.geo_version,
      readinessGate: data.readiness_gate,
      gapCount: data.gap_count,
      surfaces: data.surfaces.map((row) => ({
        surface: row.surface,
        catalogVersion: row.catalog_version,
        geoVersion: row.geo_version,
        reportedAt: row.reported_at,
        catalogMatch: row.catalog_match,
        geoMatch: row.geo_match,
      })),
      liveCategories: data.live_categories.map((row) => ({
        slug: row.slug,
        name: row.name,
        approvedVendors: row.approved_vendors,
        ready: row.ready,
      })),
    },
  };
}
