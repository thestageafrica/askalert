/**
 * The Edge Function bundle needs one copy of the catalog and geography stores, the same one the
 * capture flow reads from. These re-exports let it sync that copy without a second import path.
 */
export {
  getActiveCatalogVersion,
  syncPublishedCatalog,
  quantityPhrase,
  syncServiceSwitches,
  type CatalogRpcClient,
  type CatalogSyncResult,
} from '@askalert/catalog';
export { getActiveGeoVersion } from '@askalert/geo';
