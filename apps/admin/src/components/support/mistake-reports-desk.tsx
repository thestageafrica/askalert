'use client';

import { RecordPeople } from '../record-code';
import { Gate } from '../gate';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../../lib/admin-rpc';
import { useAdminStore } from '../../lib/admin-store';
import { chatViewerHref } from '../../lib/chat-viewer';
import { mistakeLabel, mistakeReportsSchema, type MistakeReport } from '../../lib/mistake-reports';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { EmptyState, ErrorState, FilterChips, LoadingRows, Notice, StatusBadge } from '../admin-ui';

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

type View = 'open' | 'resolved' | 'all';

export function MistakeReportsDesk() {
  const { role } = useAdminStore();
  const [view, setView] = useState<View>('open');
  const [rows, setRows] = useState<MistakeReport[] | null | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setRows(null);
    const res = await adminRpc(client, 'admin_list_mistake_reports', { p_status: view });
    const parsed = mistakeReportsSchema.safeParse(res.data);
    setRows(!res.error && parsed.success ? parsed.data : null);
  }, [view]);

  useEffect(() => {
    setRows(undefined);
    void load();
  }, [load]);

  async function resolve(id: string, note: string) {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc<{ ok?: boolean }>(client, 'admin_resolve_mistake_report', { p_report_id: id, p_note: note });
    setNotice(res.error?.message.includes('permission_denied') ? 'Ask a super admin' : res.error || res.data?.ok === false ? 'Could not resolve it. The note needs 5 to 200 characters and no contact details.' : 'Resolved.');
    await load();
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Mistakes buyers and vendors reported in their chat. A chat with an open report is not cleared by retention.</p>
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      <FilterChips<View>
        label="Show"
        options={[
          { value: 'open', label: 'Open' },
          { value: 'resolved', label: 'Resolved' },
          { value: 'all', label: 'All' },
        ]}
        value={view}
        onChange={setView}
      />
      {rows === undefined ? (
        <LoadingRows rows={3} label="Loading reports" />
      ) : rows === null ? (
        <ErrorState message="Could not load reports." onRetry={() => void load()} />
      ) : rows.length === 0 ? (
        <EmptyState title="No reports here" description="Reports appear as soon as someone sends one." />
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <Card key={row.id} row={row} mayAct={role !== 'read_only'} mayRead={role === 'super_admin' || role === 'support'} onResolve={resolve} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Card({
  row,
  mayAct,
  mayRead,
  onResolve,
}: {
  row: MistakeReport;
  mayAct: boolean;
  mayRead: boolean;
  onResolve: (id: string, note: string) => Promise<void>;
}) {
  const [note, setNote] = useState('');
  return (
    <li className="space-y-2 rounded-2xl border border-border/70 bg-card p-4 text-sm shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={row.status === 'open' ? 'warning' : 'success'}>{row.status === 'open' ? 'Open' : 'Resolved'}</StatusBadge>
        <StatusBadge tone="neutral">{mistakeLabel(row.category)}</StatusBadge>
        <span className="text-muted-foreground">
          {row.reporter_role === 'vendor' ? 'Vendor' : 'Buyer'} · {row.message_id ? 'one message' : 'whole chat'}
          {row.request_ref ? ` · ${row.request_ref}` : ''} · {when(row.created_at)}
        </span>
        <RecordPeople id={row.conversation_id} />
      </div>
      {row.note ? <p className="text-foreground [overflow-wrap:anywhere]">{row.note}</p> : null}
      {mayRead ? (
        <Link href={chatViewerHref(row.conversation_id, 'report', row.id)} className="inline-flex min-h-11 items-center font-bold underline">
          Open the chat (recorded)
        </Link>
      ) : null}
      {row.status === 'resolved' ? (
        <p className="text-muted-foreground">
          {row.handled_by_name ?? 'Staff'}
          {row.handled_at ? ` · ${when(row.handled_at)}` : ''}: {row.resolution_note}
        </p>
      ) : mayAct ? (
        <div className="flex max-w-xl flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <Input label="Resolution note (no names or contact details)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          </div>
          <Gate rpc="admin_resolve_mistake_report"><Button type="button" className="min-h-11" disabled={note.trim().length < 5} onClick={() => void onResolve(row.id, note.trim())}>
            Resolve
          </Button></Gate>
        </div>
      ) : null}
    </li>
  );
}
