'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  importCatalogDrafts,
  listBuiltInCatalogSeeds,
  loadCatalogAdminState,
  publishCatalog,
  resolveCatalogGap,
  rollbackCatalog,
  saveCatalogDraft,
  type CatalogAdminState,
  type CatalogCategorySeed,
} from '@askalert/catalog';
import {
  addServiceAlias,
  exportCatalogJson,
  parseCatalogJson,
  replaceCategory,
  savedSnapshots,
  unsavedSlugs,
  validateCategories,
  type AliasLanguage,
} from './catalog-admin';
import {
  clearLegacyCatalogCategories,
  readLegacyCatalogCategories,
} from './legacy-drafts';
import { catalogRpcClient, NOT_CONNECTED_MESSAGE } from './catalog-rpc';

export type CatalogOutcome = { ok: true } | { ok: false; error: string };

export type CatalogAdminStore = {
  ready: boolean;
  error: string | null;
  publishedVersion: number;
  /** The working copy. Edits here are local until saved. */
  drafts: CatalogCategorySeed[];
  /** Slugs with edits that are not saved yet. */
  unsaved: string[];
  invalidDrafts: CatalogAdminState['invalidDrafts'];
  versions: CatalogAdminState['versions'];
  gaps: CatalogAdminState['gaps'];
  hasBrowserDrafts: boolean;
  refresh: () => Promise<void>;
  editCategory: (seed: CatalogCategorySeed) => void;
  saveChanges: () => Promise<CatalogOutcome>;
  publish: (changeNote: string) => Promise<CatalogOutcome>;
  rollback: (version: number) => Promise<CatalogOutcome>;
  addGapAlias: (
    gapId: string,
    term: string,
    categorySlug: string,
    serviceSlug: string,
    language?: AliasLanguage,
  ) => Promise<CatalogOutcome>;
  loadBuiltInDrafts: () => Promise<CatalogOutcome>;
  importBrowserDrafts: () => Promise<CatalogOutcome>;
  importJson: (raw: string) => Promise<CatalogOutcome>;
  exportJson: () => string;
};

const CatalogAdminContext = createContext<CatalogAdminStore | null>(null);

export function CatalogAdminProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remote, setRemote] = useState<CatalogAdminState | null>(null);
  const [drafts, setDrafts] = useState<CatalogCategorySeed[]>([]);
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [hasBrowserDrafts, setHasBrowserDrafts] = useState(false);

  const refresh = useCallback(async () => {
    const client = catalogRpcClient();
    if (!client) {
      setError(NOT_CONNECTED_MESSAGE);
      setReady(true);
      return;
    }
    const result = await loadCatalogAdminState(client);
    if (result.ok) {
      setRemote(result.state);
      setDrafts(result.state.drafts);
      setSaved(savedSnapshots(result.state.drafts));
      setError(null);
    } else {
      setError(result.error);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    setHasBrowserDrafts(readLegacyCatalogCategories() !== null);
    void refresh();
  }, [refresh]);

  const unsaved = useMemo(() => unsavedSlugs(drafts, saved), [drafts, saved]);

  const editCategory = useCallback((seed: CatalogCategorySeed) => {
    setDrafts((current) => replaceCategory(current, seed));
  }, []);

  const saveChanges = useCallback(async (): Promise<CatalogOutcome> => {
    const client = catalogRpcClient();
    if (!client) return { ok: false, error: NOT_CONNECTED_MESSAGE };
    for (const draft of drafts) {
      if (saved[draft.category_slug] === JSON.stringify(draft)) continue;
      const result = await saveCatalogDraft(client, draft);
      if (!result.ok) return { ok: false, error: `${draft.category_name}: ${result.error}` };
    }
    await refresh();
    return { ok: true };
  }, [drafts, refresh, saved]);

  const publish = useCallback(
    async (changeNote: string): Promise<CatalogOutcome> => {
      const client = catalogRpcClient();
      if (!client) return { ok: false, error: NOT_CONNECTED_MESSAGE };
      const saveResult = await saveChanges();
      if (!saveResult.ok) return saveResult;
      const result = await publishCatalog(client, changeNote);
      if (!result.ok) return { ok: false, error: result.error };
      await refresh();
      return { ok: true };
    },
    [refresh, saveChanges],
  );

  const rollback = useCallback(
    async (version: number): Promise<CatalogOutcome> => {
      const client = catalogRpcClient();
      if (!client) return { ok: false, error: NOT_CONNECTED_MESSAGE };
      const result = await rollbackCatalog(client, version);
      if (!result.ok) return { ok: false, error: result.error };
      await refresh();
      return { ok: true };
    },
    [refresh],
  );

  const addGapAlias = useCallback(
    async (
      gapId: string,
      term: string,
      categorySlug: string,
      serviceSlug: string,
      language: AliasLanguage = 'en',
    ): Promise<CatalogOutcome> => {
      const client = catalogRpcClient();
      if (!client) return { ok: false, error: NOT_CONNECTED_MESSAGE };
      const category = drafts.find((item) => item.category_slug === categorySlug);
      if (!category) return { ok: false, error: 'Pick a category that has a draft.' };
      const aliased = addServiceAlias(category, serviceSlug, term, language);
      if (!aliased.ok) return aliased;
      const saveResult = await saveCatalogDraft(client, aliased.category);
      if (!saveResult.ok) return { ok: false, error: saveResult.error };
      const resolved = await resolveCatalogGap(client, gapId);
      if (!resolved.ok) return { ok: false, error: resolved.error };
      await refresh();
      return { ok: true };
    },
    [drafts, refresh],
  );

  const loadBuiltInDrafts = useCallback(async (): Promise<CatalogOutcome> => {
    const client = catalogRpcClient();
    if (!client) return { ok: false, error: NOT_CONNECTED_MESSAGE };
    const result = await importCatalogDrafts(client, listBuiltInCatalogSeeds());
    if (!result.ok) return { ok: false, error: result.error };
    await refresh();
    return { ok: true };
  }, [refresh]);

  const importBrowserDrafts = useCallback(async (): Promise<CatalogOutcome> => {
    const client = catalogRpcClient();
    if (!client) return { ok: false, error: NOT_CONNECTED_MESSAGE };
    const legacy = readLegacyCatalogCategories();
    if (!legacy) return { ok: false, error: 'No drafts from this browser were found.' };
    const checked = validateCategories(legacy);
    if (!checked.ok) return { ok: false, error: checked.error };
    const result = await importCatalogDrafts(client, checked.categories);
    if (!result.ok) return { ok: false, error: result.error };
    clearLegacyCatalogCategories();
    setHasBrowserDrafts(false);
    await refresh();
    return { ok: true };
  }, [refresh]);

  const importJson = useCallback(
    async (raw: string): Promise<CatalogOutcome> => {
      const client = catalogRpcClient();
      if (!client) return { ok: false, error: NOT_CONNECTED_MESSAGE };
      const parsed = parseCatalogJson(raw);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      const result = await importCatalogDrafts(client, parsed.categories);
      if (!result.ok) return { ok: false, error: result.error };
      await refresh();
      return { ok: true };
    },
    [refresh],
  );

  const exportJson = useCallback(() => exportCatalogJson(drafts), [drafts]);

  const value = useMemo<CatalogAdminStore>(
    () => ({
      ready,
      error,
      publishedVersion: remote?.publishedVersion ?? 0,
      drafts,
      unsaved,
      invalidDrafts: remote?.invalidDrafts ?? [],
      versions: remote?.versions ?? [],
      gaps: remote?.gaps ?? [],
      hasBrowserDrafts,
      refresh,
      editCategory,
      saveChanges,
      publish,
      rollback,
      addGapAlias,
      loadBuiltInDrafts,
      importBrowserDrafts,
      importJson,
      exportJson,
    }),
    [
      addGapAlias,
      drafts,
      editCategory,
      error,
      exportJson,
      hasBrowserDrafts,
      importBrowserDrafts,
      importJson,
      loadBuiltInDrafts,
      publish,
      ready,
      refresh,
      remote,
      rollback,
      saveChanges,
      unsaved,
    ],
  );

  return <CatalogAdminContext.Provider value={value}>{children}</CatalogAdminContext.Provider>;
}

export function useCatalogAdminStore(): CatalogAdminStore {
  const value = useContext(CatalogAdminContext);
  if (!value) {
    throw new Error('useCatalogAdminStore must be used inside CatalogAdminProvider.');
  }
  return value;
}
