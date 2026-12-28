'use client';

import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';

export async function clubAdminCall(fn: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: string | null }> {
  const client = adminBrowserClient();
  if (!client) return { data: null, error: 'Sign in required.' };
  const res = await adminRpc(client, fn, args);
  return { data: res.data, error: res.error?.message ?? null };
}
