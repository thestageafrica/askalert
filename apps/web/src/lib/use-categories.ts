'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  findSeedCategoryBySlug,
  type CategoryConfig,
} from '@askalert/category-engine';
import { getPublicCategoryBySlug, listPublicCategories } from '@askalert/db';
import { applyPublishedCatalog, mergeBuyerCategories } from './buyer-categories';
import { useCatalogVersion } from './catalog/catalog-sync';
import { webBrowserClient, webSupabaseEnabled, webSupabaseEnv } from './supabase-browser';

export function useCategories(): {
  categories: CategoryConfig[];
  loading: boolean;
  error: string | null;
} {
  const useRemote = webSupabaseEnabled();
  const catalogVersion = useCatalogVersion();
  const [remote, setRemote] = useState<CategoryConfig[]>([]);
  const [loading, setLoading] = useState(useRemote);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!useRemote) {
      return;
    }

    let cancelled = false;
    setLoading(true);

    const client = webBrowserClient();
    if (!client) {
      setRemote([]);
      setError('Supabase is on but URL/anon key are missing from this build.');
      setLoading(false);
      return;
    }

    void listPublicCategories(client, webSupabaseEnv())
      .then((rows) => {
        if (!cancelled) {
          setRemote(rows);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load categories');
          setRemote([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [useRemote]);

  // The published catalog is re-applied whenever its version changes.
  const categories = useMemo(
    () => (useRemote && loading ? [] : mergeBuyerCategories(remote)),
    // catalogVersion is not read inside, but a new version must produce a new list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [remote, useRemote, loading, catalogVersion],
  );

  return { categories, loading, error };
}

export function useCategory(slug: string): {
  category: CategoryConfig | undefined;
  loading: boolean;
  error: string | null;
} {
  const useRemote = webSupabaseEnabled();
  const catalogVersion = useCatalogVersion();
  const [base, setBase] = useState<CategoryConfig | undefined>(() =>
    useRemote ? undefined : findSeedCategoryBySlug(slug),
  );
  const [loading, setLoading] = useState(useRemote);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!useRemote) {
      setBase(findSeedCategoryBySlug(slug));
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    const client = webBrowserClient();
    if (!client) {
      setBase(findSeedCategoryBySlug(slug));
      setError('Supabase is on but URL/anon key are missing from this build.');
      setLoading(false);
      return;
    }

    void getPublicCategoryBySlug(slug, client, webSupabaseEnv())
      .then((row) => {
        if (!cancelled) {
          setBase(row ?? findSeedCategoryBySlug(slug));
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load category');
          setBase(findSeedCategoryBySlug(slug));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [slug, useRemote]);

  const category = useMemo(
    () => (base ? applyPublishedCatalog(base) : undefined),
    // catalogVersion is not read inside, but a new version must produce a new result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base, catalogVersion],
  );

  return { category, loading, error };
}
