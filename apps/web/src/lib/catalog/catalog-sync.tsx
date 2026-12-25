'use client';

import {
  applyCachedCatalog,
  getActiveCatalogVersion,
  getServiceSwitchKey,
  subscribeServiceSwitches,
  syncServiceSwitches,
  type SwitchRpcClient,
  subscribeActiveCatalog,
  syncPublishedCatalog,
  type CatalogRpcClient,
  type CatalogStorage,
} from '@askalert/catalog';
import { getActiveGeoVersion, subscribeActiveGeo } from '@askalert/geo';
import { usePathname } from 'next/navigation';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { webBrowserClient } from '../supabase-browser';
import { surfaceForPath } from './catalog-surface';

/** How often a screen that stays open checks for a new catalog version. */
const CHECK_EVERY_MS = 60_000;

function subscribe(listener: () => void): () => void {
  const stopCatalog = subscribeActiveCatalog(listener);
  const stopGeo = subscribeActiveGeo(listener);
  const stopSwitches = subscribeServiceSwitches(listener);
  return () => {
    stopCatalog();
    stopGeo();
    stopSwitches();
  };
}

function currentKey(): string {
  return `${getActiveCatalogVersion()}:${getActiveGeoVersion()}:${getServiceSwitchKey()}`;
}

/**
 * Call this in any component that reads the catalog or geography while rendering.
 * It re-renders the component when a new version is published. Nothing remounts,
 * so a form someone is filling in keeps its answers.
 */
export function useCatalogVersion(): string {
  return useSyncExternalStore(subscribe, currentKey, () => '0:0');
}

function deviceStorage(): CatalogStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Keeps this screen on the newest published catalog. It uses the last good copy on the
 * device at once, checks the version on load, on focus and about every minute, and tells
 * admin which version this screen shows.
 */
export function CatalogSyncProvider({ children }: { children: ReactNode }) {
  const surface = surfaceForPath(usePathname());

  useEffect(() => {
    const storage = deviceStorage();
    applyCachedCatalog(storage);

    const client = webBrowserClient() as unknown as CatalogRpcClient | null;
    if (!client) return undefined;

    const check = () => {
      void syncPublishedCatalog(client, { storage, surface });
      void syncServiceSwitches(client as unknown as SwitchRpcClient);
    };
    check();

    const timer = window.setInterval(check, CHECK_EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [surface]);

  return <>{children}</>;
}
