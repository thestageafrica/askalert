import {
  categoryConfigSchema,
  listSeedCategories,
  findSeedCategoryBySlug,
  type CategoryConfig,
} from '@askalert/category-engine';
import type { AskAlertSupabase } from './client';
import { isSupabaseEnabled, type EnvLike } from './feature-flag';

function parseConfig(raw: unknown): CategoryConfig {
  const result = categoryConfigSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid category config in database: ${result.error.message}`);
  }
  return result.data;
}

/** Public web: Live categories from Supabase, or mock seeds when the flag is off. */
export async function listPublicCategories(
  client: AskAlertSupabase | null,
  env: EnvLike = process.env as EnvLike,
): Promise<CategoryConfig[]> {
  if (!isSupabaseEnabled(env) || !client) {
    return [...listSeedCategories()];
  }

  const { data: categories, error } = await client
    .from('categories')
    .select('id, slug, name, icon, status, current_version_id')
    .in('status', ['live', 'pilot'])
    .order('name');

  if (error) {
    throw new Error(`Failed to list live categories: ${error.message}`);
  }

  if (!categories || categories.length === 0) {
    return [];
  }

  const versionIds = categories
    .map((row) => row.current_version_id)
    .filter((id): id is string => Boolean(id));

  if (versionIds.length === 0) {
    return [];
  }

  const { data: versions, error: versionError } = await client
    .from('category_versions')
    .select('id, config')
    .in('id', versionIds)
    .eq('published', true);

  if (versionError) {
    throw new Error(`Failed to load category versions: ${versionError.message}`);
  }

  const byId = new Map((versions ?? []).map((row) => [row.id, row.config]));
  return categories
    .map((category) => {
      if (!category.current_version_id) {
        return null;
      }
      const raw = byId.get(category.current_version_id);
      if (!raw) {
        return null;
      }
      try {
        return parseConfig(raw);
      } catch {
        return null;
      }
    })
    .filter((config): config is CategoryConfig => config !== null);
}

export async function getPublicCategoryBySlug(
  slug: string,
  client: AskAlertSupabase | null,
  env: EnvLike = process.env as EnvLike,
): Promise<CategoryConfig | undefined> {
  if (!isSupabaseEnabled(env) || !client) {
    return findSeedCategoryBySlug(slug);
  }

  const { data: category, error } = await client
    .from('categories')
    .select('id, current_version_id, status')
    .eq('slug', slug)
    .in('status', ['live', 'pilot'])
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to load category "${slug}": ${error.message}`);
  }
  if (!category?.current_version_id) {
    return undefined;
  }

  const { data: version, error: versionError } = await client
    .from('category_versions')
    .select('config, published')
    .eq('id', category.current_version_id)
    .eq('published', true)
    .maybeSingle();

  if (versionError) {
    throw new Error(`Failed to load version for "${slug}": ${versionError.message}`);
  }
  if (!version) {
    return undefined;
  }

  return parseConfig(version.config);
}
