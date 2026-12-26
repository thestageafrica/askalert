import { adminRpc } from './admin-rpc';
import { adminBrowserClient } from './supabase-browser';
import { handlingMapSchema, type HandlingMap } from './payout-handling';

/** Method and handler by payout id. Empty when it cannot be read, which shows as "Not recorded". */
export async function fetchPayoutHandling(ids: readonly string[]): Promise<HandlingMap> {
  const sb = adminBrowserClient();
  if (!sb || ids.length === 0) return {};
  const { data } = await adminRpc(sb, 'admin_payout_handling', { p_ids: ids });
  const parsed = handlingMapSchema.safeParse(data);
  return parsed.success ? parsed.data : {};
}
