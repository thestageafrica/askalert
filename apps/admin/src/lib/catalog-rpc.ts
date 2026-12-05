import type { CatalogRpcClient } from '@askalert/catalog';
import { adminBrowserClient, adminSupabaseEnabled } from './supabase-browser';

export const NOT_CONNECTED_MESSAGE =
  'This admin build is not connected to Supabase, so catalog and geography changes cannot be saved.';

/** The signed-in admin client, for the catalog and geography database functions. */
export function catalogRpcClient(): CatalogRpcClient | null {
  if (!adminSupabaseEnabled()) return null;
  return (adminBrowserClient() as unknown as CatalogRpcClient | null) ?? null;
}
