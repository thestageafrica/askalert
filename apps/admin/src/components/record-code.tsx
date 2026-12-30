'use client';

import { useMemo } from 'react';
import { cn } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';
import { createBatch } from '../lib/record-batch';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const codes = createBatch<string>(async (ids) => {
  const sb = adminBrowserClient();
  if (!sb) return null;
  const { data, error } = await adminRpc<Record<string, string>>(sb, 'admin_record_codes', { p_ids: ids });
  return error ? null : data;
});

/** The readable ids (VN-, BK-, VS-, and a person's AK- ID) of the records a screen names. */
export const useRecordCodes = codes.useMany;

/** A record's readable id, shown beside its name. Nothing while loading. */
export function RecordCode({ id, className }: { id: string | null | undefined; className?: string }) {
  const code = useRecordCodes([id])(id);
  return code ? <span className={cn('whitespace-nowrap font-mono text-[11px] font-semibold text-muted-foreground', className)}>{code}</span> : null;
}

export type RecordPeopleIds = { person?: string; buyer?: string; vendor?: string };

/** The user IDs behind records of any kind: a booking, a payment, a photo, a chat, a case, or an account itself. */
async function loadRecordPeople(ids: string[]): Promise<Record<string, RecordPeopleIds> | null> {
  const sb = adminBrowserClient();
  const real = ids.filter((id) => UUID.test(id));
  if (!sb) return null;
  const all: Record<string, RecordPeopleIds> = {};
  for (let from = 0; from < real.length; from += 300) {
    const { data, error } = await adminRpc<Record<string, RecordPeopleIds>>(sb, 'admin_record_people', { p_ids: real.slice(from, from + 300) });
    if (error) return null;
    Object.assign(all, data);
  }
  return all;
}
const people = createBatch<RecordPeopleIds>(loadRecordPeople);
export const useRecordPeople = people.useMany;

/** The user ID of whoever a record belongs to: "AK-7H3-Q9M", or "Buyer AK-…, Vendor AK-…". Nothing while loading, or for a visitor with no account. */
export function RecordPeople({ id, only, className }: { id: string | null | undefined; only?: 'buyer' | 'vendor'; className?: string }) {
  const ids = useMemo(() => [id], [id]);
  const found = useRecordPeople(ids)(id);
  const shown = found
    ? (['person', 'buyer', 'vendor'] as const).flatMap((side) => (found[side] && (!only || only === side || side === 'person') ? [side === 'person' || only ? found[side] : `${side === 'buyer' ? 'Buyer' : 'Vendor'} ${found[side]}`] : []))
    : [];
  return shown.length ? <span className={cn('font-mono text-[11px] font-semibold text-muted-foreground', className)}>{shown.join(', ')}</span> : null;
}
