/** "Book me on AskAlert": a vendor's own link. The request goes to that vendor only. */
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';
import { getSiteUrl } from '../site';

const vendorSchema = z.object({ open: z.boolean(), name: z.string().default('This vendor'), categories: z.array(z.string()).default([]) });
export type DirectVendor = { id: string; open: boolean; name: string; categories: string[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const call = async (name: string, args: Record<string, unknown>) =>
  (await (authClient() as unknown as SupabaseClient | null)?.rpc(name, args)) ?? { data: null, error: { message: 'offline' } };

/** A link that is wrong, paused or blocked all read the same: not open. Null when nothing could be asked. */
export async function loadDirectVendor(id: string): Promise<DirectVendor | null> {
  if (!UUID.test(id)) return { id: '', open: false, name: '', categories: [] };
  const { data, error } = await call('my_direct_vendor', { p_vendor: id });
  const parsed = vendorSchema.safeParse(data);
  return error || !parsed.success ? null : { id, ...parsed.data };
}

export async function loadMyBookMe(): Promise<string | null> {
  const { data, error } = await call('my_book_me', {});
  const parsed = z.object({ vendor_id: z.string().uuid().nullable() }).safeParse(data);
  return error || !parsed.success ? null : parsed.data.vendor_id;
}

export const bookMeUrl = (vendorId: string): string => `${getSiteUrl()}/app/book/?v=${vendorId}`;
export const bookMeMessage = (vendorId: string): string =>
  `You can now book me on AskAlert. Tell me what you need here and I will send you a price: ${bookMeUrl(vendorId)}`;
export const requestFor = (category: string, vendorId: string): string => `/app/new/${category}/?for=${vendorId}`;
