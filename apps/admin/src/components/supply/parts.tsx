'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { z } from 'zod';
import { listLocationsForState, listStates } from '@askalert/geo';
import { Input } from '@askalert/ui';
import { adminRpc } from '../../lib/admin-rpc';
import { useCatalogAdminStore } from '../../lib/catalog-admin-store';
import { useGeoAdminStore } from '../../lib/geo-admin-store';
import { plain, supplyProblem } from '../../lib/supply';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { ConfirmDialog, LoadingRows, Notice } from '../admin-ui';

export async function supplyCall(fn: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: string | null }> {
  const client = adminBrowserClient();
  if (!client) return { data: null, error: 'Sign in required.' };
  const { data, error } = await adminRpc(client, fn, args);
  return { data, error: error ? supplyProblem(error.message) : null };
}

/** Reads one list. Null while it loads; a string when it could not be read. */
export function useSupplyRead<S extends z.ZodTypeAny>(schema: S, fn: string, args: Record<string, unknown> = {}, turn = 0): z.infer<S> | string | null {
  const [state, setState] = useState<z.infer<S> | string | null>(null);
  const key = JSON.stringify(args);
  useEffect(() => {
    let live = true;
    void supplyCall(fn, JSON.parse(key) as Record<string, unknown>).then(({ data, error }) => {
      if (!live) return;
      const parsed = schema.safeParse(data);
      setState(error ?? (parsed.success ? parsed.data : 'Could not read this. Reload the page.'));
    });
    return () => {
      live = false;
    };
  }, [schema, fn, key, turn]);
  return state;
}

/** Shows the list, or that it is loading, or why it could not be read. */
export function Loaded<T>({ data, children }: { data: T | string | null; children: (data: T) => ReactNode }) {
  if (data === null) return <LoadingRows rows={3} />;
  if (typeof data === 'string') return <Notice tone="warning">{data}</Notice>;
  return <>{children(data)}</>;
}

export type Option = { value: string; label: string };
/** Names of categories and areas, and the choices for a form. */
export function usePlaces() {
  const { drafts } = useCatalogAdminStore();
  const { draft } = useGeoAdminStore();
  return useMemo(() => {
    const categories: Option[] = drafts.filter((d) => d.status !== 'archived').map((d) => ({ value: d.category_slug, label: d.category_name }));
    const states = listStates(draft.nodes);
    const areas: Option[] = states.flatMap((s) => listLocationsForState(s.slug, draft.nodes, { includeStatewide: false }).map((n) => ({ value: `${s.slug}:${n.slug}`, label: states.length > 1 ? `${n.name}, ${s.name}` : n.name })));
    const area = new Map(areas.flatMap((a) => [[a.value, a.label], [a.value.split(':')[1] ?? a.value, a.label]] as [string, string][]));
    const category = new Map(categories.map((c) => [c.value, c.label]));
    return {
      categories, areas,
      categoryName: (slug: string | null) => category.get(slug ?? '') ?? plain(slug),
      areaName: (slug: string | null) => area.get(slug ?? '') ?? plain(slug),
      services: (slug: string): Option[] => (drafts.find((d) => d.category_slug === slug)?.services ?? []).map((s) => ({ value: s.slug, label: s.name })),
    };
  }, [drafts, draft.nodes]);
}

/** A yes-or-no box that needs a reason. */
export function ReasonBox({ title, text, label, danger = false, onSend, onClose, children }: {
  title: string; text?: ReactNode; label: string; danger?: boolean; onSend: (reason: string) => Promise<string | null>; onClose: () => void; children?: ReactNode;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async () => {
    if (reason.trim().length < 5) return setProblem('Give a reason of at least 5 letters.');
    setBusy(true);
    const error = await onSend(reason.trim());
    setBusy(false);
    if (error) setProblem(error);
    else onClose();
  };
  return (
    <ConfirmDialog open title={title} description={text} confirmLabel={label} danger={danger} busy={busy} onConfirm={() => void send()} onCancel={onClose}>
      <div className="space-y-3">
        {children}
        <Input label="Reason" value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
        {problem ? <Notice tone="warning">{problem}</Notice> : null}
      </div>
    </ConfirmDialog>
  );
}

export const day = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }) : '');
export const Tick = ({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (on: boolean) => void }) => (
  <label className="flex min-h-11 items-center gap-3 text-sm">
    <input type="checkbox" className="h-5 w-5 accent-orange-500" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    <span>{label}</span>
  </label>
);
