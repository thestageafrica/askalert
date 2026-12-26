'use client';

import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';
import { createBatch } from '../lib/record-batch';

const codes = createBatch<string>(async (ids) => {
  const sb = adminBrowserClient();
  if (!sb) return null;
  const { data, error } = await adminRpc<Record<string, string>>(sb, 'admin_record_codes', { p_ids: ids });
  return error ? null : data;
});

/** The readable ids (BY-, VN-, BK-, VS-) of the records a screen names. */
export const useRecordCodes = codes.useMany;

/** A record's readable id, shown beside its name. Nothing while loading. */
export function RecordCode({ id }: { id: string | null | undefined }) {
  const code = useRecordCodes([id])(id);
  return code ? <span className="whitespace-nowrap font-mono text-[11px] font-semibold text-muted-foreground">{code}</span> : null;
}
