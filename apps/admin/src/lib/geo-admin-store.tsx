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
  loadGeoAdminState,
  publishGeo,
  rollbackGeo,
  saveGeoDraft,
  type GeoAdminDraft,
  type GeoAdminVersion,
} from '@askalert/catalog';
import type { GeoNode } from '@askalert/geo';
import {
  archiveGeoNode,
  builtInGeoDraft,
  exportGeoCsv,
  geoDraftFromLegacyNodes,
  importGeoCsv,
  mergeGeoAdminNodes,
  setCategoryActivation,
  upsertGeoNode,
} from './geo-admin';
import { catalogRpcClient, NOT_CONNECTED_MESSAGE } from './catalog-rpc';
import { clearLegacyGeoNodes, readLegacyGeoNodes } from './legacy-drafts';
import type { LocalResult } from './catalog-admin';

type GeoOutcome = { ok: true } | { ok: false; error: string };

export type GeoAdminStore = {
  ready: boolean;
  error: string | null;
  draft: GeoAdminDraft;
  unsaved: boolean;
  publishedVersion: number;
  versions: GeoAdminVersion[];
  hasBrowserDraft: boolean;
  upsertNode: (node: GeoNode) => void;
  archiveNode: (nodeId: string) => LocalResult;
  mergeNodes: (sourceId: string, targetId: string) => LocalResult;
  importCsv: (csv: string) => LocalResult;
  exportCsv: () => string;
  setActivation: (categorySlug: string, locationSlugs: string[]) => void;
  resetToBuiltIn: () => void;
  saveChanges: () => Promise<GeoOutcome>;
  publish: (changeNote: string) => Promise<GeoOutcome>;
  rollback: (version: number) => Promise<GeoOutcome>;
  importBrowserDraft: () => Promise<GeoOutcome>;
};

const GeoAdminContext = createContext<GeoAdminStore | null>(null);

export function GeoAdminProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<GeoAdminDraft>(builtInGeoDraft);
  const [unsaved, setUnsaved] = useState(false);
  const [publishedVersion, setPublishedVersion] = useState(0);
  const [versions, setVersions] = useState<GeoAdminVersion[]>([]);
  const [hasBrowserDraft, setHasBrowserDraft] = useState(false);

  const refresh = useCallback(async () => {
    const client = catalogRpcClient();
    if (!client) {
      setError(NOT_CONNECTED_MESSAGE);
      setReady(true);
      return;
    }
    const result = await loadGeoAdminState(client);
    if (result.ok) {
      setPublishedVersion(result.state.publishedVersion);
      setVersions(result.state.versions);
      // No saved draft yet: show the built-in places as a draft that still needs saving.
      setDraft(result.state.draft ?? builtInGeoDraft());
      setUnsaved(result.state.draft === null);
      setError(null);
    } else {
      setError(result.error);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    setHasBrowserDraft(readLegacyGeoNodes() !== null);
    void refresh();
  }, [refresh]);

  const commit = useCallback((next: GeoAdminDraft) => {
    setDraft(next);
    setUnsaved(true);
  }, []);

  const upsertNode = useCallback((node: GeoNode) => commit(upsertGeoNode(draft, node)), [commit, draft]);

  const archiveNode = useCallback(
    (nodeId: string): LocalResult => {
      const result = archiveGeoNode(draft, nodeId);
      if (!result.ok) return result;
      commit(result.draft);
      return { ok: true };
    },
    [commit, draft],
  );

  const mergeNodes = useCallback(
    (sourceId: string, targetId: string): LocalResult => {
      const result = mergeGeoAdminNodes(draft, sourceId, targetId);
      if (!result.ok) return result;
      commit(result.draft);
      return { ok: true };
    },
    [commit, draft],
  );

  const importCsv = useCallback(
    (csv: string): LocalResult => {
      const result = importGeoCsv(draft, csv);
      if (!result.ok) return result;
      commit(result.draft);
      return { ok: true };
    },
    [commit, draft],
  );

  const exportCsv = useCallback(() => exportGeoCsv(draft), [draft]);

  const setActivation = useCallback(
    (categorySlug: string, locationSlugs: string[]) =>
      commit(setCategoryActivation(draft, categorySlug, locationSlugs)),
    [commit, draft],
  );

  const resetToBuiltIn = useCallback(() => commit(builtInGeoDraft()), [commit]);

  const saveChanges = useCallback(async (): Promise<GeoOutcome> => {
    const client = catalogRpcClient();
    if (!client) return { ok: false, error: NOT_CONNECTED_MESSAGE };
    const result = await saveGeoDraft(client, draft);
    if (!result.ok) return { ok: false, error: result.error };
    await refresh();
    return { ok: true };
  }, [draft, refresh]);

  const publish = useCallback(
    async (changeNote: string): Promise<GeoOutcome> => {
      const client = catalogRpcClient();
      if (!client) return { ok: false, error: NOT_CONNECTED_MESSAGE };
      if (unsaved) {
        const saved = await saveChanges();
        if (!saved.ok) return saved;
      }
      const result = await publishGeo(client, changeNote);
      if (!result.ok) return { ok: false, error: result.error };
      await refresh();
      return { ok: true };
    },
    [refresh, saveChanges, unsaved],
  );

  const rollback = useCallback(
    async (version: number): Promise<GeoOutcome> => {
      const client = catalogRpcClient();
      if (!client) return { ok: false, error: NOT_CONNECTED_MESSAGE };
      const result = await rollbackGeo(client, version);
      if (!result.ok) return { ok: false, error: result.error };
      await refresh();
      return { ok: true };
    },
    [refresh],
  );

  const importBrowserDraft = useCallback(async (): Promise<GeoOutcome> => {
    const client = catalogRpcClient();
    if (!client) return { ok: false, error: NOT_CONNECTED_MESSAGE };
    const legacy = readLegacyGeoNodes();
    if (!legacy) return { ok: false, error: 'No geography draft from this browser was found.' };
    const checked = geoDraftFromLegacyNodes(legacy);
    if (!checked.ok) return { ok: false, error: checked.error };
    const result = await saveGeoDraft(client, checked.draft);
    if (!result.ok) return { ok: false, error: result.error };
    clearLegacyGeoNodes();
    setHasBrowserDraft(false);
    await refresh();
    return { ok: true };
  }, [refresh]);

  const value = useMemo<GeoAdminStore>(
    () => ({
      ready,
      error,
      draft,
      unsaved,
      publishedVersion,
      versions,
      hasBrowserDraft,
      upsertNode,
      archiveNode,
      mergeNodes,
      importCsv,
      exportCsv,
      setActivation,
      resetToBuiltIn,
      saveChanges,
      publish,
      rollback,
      importBrowserDraft,
    }),
    [
      archiveNode,
      draft,
      error,
      exportCsv,
      hasBrowserDraft,
      importBrowserDraft,
      importCsv,
      mergeNodes,
      publish,
      publishedVersion,
      ready,
      resetToBuiltIn,
      rollback,
      saveChanges,
      setActivation,
      unsaved,
      upsertNode,
      versions,
    ],
  );

  return <GeoAdminContext.Provider value={value}>{children}</GeoAdminContext.Provider>;
}

export function useGeoAdminStore(): GeoAdminStore {
  const value = useContext(GeoAdminContext);
  if (!value) {
    throw new Error('useGeoAdminStore must be used inside GeoAdminProvider.');
  }
  return value;
}
