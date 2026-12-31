'use client';

import { countOf } from '@askalert/core';
import { useEffect, useState } from 'react';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { SEVERITY, personSchema, type TrustPerson } from '../lib/trust';
import { StatusBadge } from './admin-ui';
import { RecordPeople } from './record-code';

/** On the user's page: how many accounts share a device or a bank account, and the open flags. Nothing while signals are off. */
export function TrustPersonLines({ userId, data }: { userId: string; data?: TrustPerson }) {
  const [view, setView] = useState<TrustPerson | null>(data ?? null);
  useEffect(() => {
    if (data) return;
    let live = true;
    const client = adminBrowserClient();
    if (client) void adminRpc(client, 'admin_trust_person', { p_user_id: userId }).then((reply) => {
      const parsed = personSchema.safeParse(reply.data);
      if (live && parsed.success) setView(parsed.data);
    });
    return () => { live = false; };
  }, [data, userId]);
  if (!view?.on) return null;
  const devices = view.linked.filter((l) => l.device).length;
  return (
    <div className="space-y-2">
      <p className="text-sm text-foreground">
        Linked accounts: {view.linked.length}{view.linked.length > 0 ? ` (${[devices ? 'same device' : null, view.linked.some((l) => l.bank) ? 'same bank account' : null].filter(Boolean).join(', ')})` : ''} · Open flags: {view.flags.length === 0 ? 'none' : view.flags.length}
      </p>
      {view.held ? <StatusBadge tone="warning">Plug and Prize Draw rewards wait for a review</StatusBadge> : null}
      {view.flags.map((f) => <p key={f.id}><a className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-orange-text underline underline-offset-2" href={`/trust/?flag=${f.id}`}><StatusBadge tone={SEVERITY[f.severity].tone}>{SEVERITY[f.severity].label}</StatusBadge>{f.title}</a></p>)}
      {view.linked.length > 0 ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-bold text-foreground">{countOf(view.linked.length, 'linked account')}</summary>
          <ul>{view.linked.map((l) => <li key={l.user_id} className="text-sm"><a className="inline-flex min-h-11 items-center gap-2 text-orange-text underline underline-offset-2" href={`/users/detail/?id=${l.user_id}`}><RecordPeople id={l.user_id} /></a> {l.state !== 'active' ? <StatusBadge tone="danger">{l.state === 'banned' ? 'Banned' : 'Suspended'}</StatusBadge> : null}</li>)}</ul>
        </details>
      ) : null}
    </div>
  );
}
