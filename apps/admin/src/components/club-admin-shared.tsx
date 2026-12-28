'use client';

import { useState, type ReactNode } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import type { AdminAction } from '../lib/permissions';
import { adminBrowserClient } from '../lib/supabase-browser';
import { Gate } from './gate';

export async function clubAdminCall(fn: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: string | null }> {
  const client = adminBrowserClient();
  if (!client) return { data: null, error: 'Sign in required.' };
  const res = await adminRpc(client, fn, args);
  return { data: res.data, error: res.error?.message ?? null };
}

export type Run = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

export interface Field {
  key: string;
  label: string;
  initial?: string;
  type?: string;
}

/** A small form: named boxes and one button. `send` turns the typed text into the call, or null if it is not valid. */
export function ActionForm({ rpc, button, fields, send }: { rpc: AdminAction; button: string; fields: Field[]; send: (values: Record<string, string>) => Promise<unknown> | null }) {
  const start = () => Object.fromEntries(fields.map((f) => [f.key, f.initial ?? '']));
  const [values, setValues] = useState<Record<string, string>>(start);
  const [bad, setBad] = useState(false);
  return (
    <form
      className="grid gap-2 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        setBad(send(values) === null);
      }}
    >
      {fields.map((f) => (
        <Input key={f.key} label={f.label} type={f.type ?? 'text'} value={values[f.key] ?? ''} onChange={(event) => setValues({ ...values, [f.key]: event.target.value })} />
      ))}
      <div className="sm:col-span-2">
        {bad ? <p role="alert" className="pb-1 text-sm font-semibold">Check the figures.</p> : null}
        <Gate rpc={rpc}>
          <Button type="submit" variant="secondary" className="min-h-11">{button}</Button>
        </Gate>
      </div>
    </form>
  );
}

export function Rows({ rows, empty }: { rows: { key: string; text: ReactNode; side?: ReactNode }[]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm">
          <span>{r.text}</span>
          {r.side ? <span className="flex flex-wrap items-center gap-2">{r.side}</span> : null}
        </li>
      ))}
    </ul>
  );
}
