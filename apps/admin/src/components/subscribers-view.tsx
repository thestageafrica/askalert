'use client';

/** Admin, Subscribers: how many people asked for AskAlert news, a search by email, and a CSV of the list. Sending newsletters is not built. */
import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { SOURCE_NAMES, STATUS_NAMES, subscriberListSchema, subscribersCsv, type SubscriberList } from '../lib/subscribers';
import { LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';

const PAGE = 50;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }) : '');

export function SubscribersView() {
  const [list, setList] = useState<SubscriberList | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const ask = useCallback(async (exporting: boolean, offset: number) => {
    const client = adminBrowserClient();
    if (!client) return { list: null, error: 'Sign in required.' };
    const res = await adminRpc(client, 'admin_newsletter_subscribers', { p_q: q.trim() || null, p_status: status || null, p_limit: exporting ? 5000 : PAGE, p_offset: exporting ? 0 : offset, p_export: exporting });
    const parsed = subscriberListSchema.safeParse(res.data);
    return res.error || !parsed.success ? { list: null, error: 'Could not read the list. Is migration 555 applied?' } : { list: parsed.data, error: null };
  }, [q, status]);

  const show = useCallback(async (p: number) => {
    const { list: next, error } = await ask(false, p * PAGE);
    if (!next) return setNotice(error);
    setPage(p);
    setList(next);
  }, [ask]);

  useEffect(() => {
    void show(0);
    // Only the first opening loads by itself; a search runs when Search is pressed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const download = async () => {
    const { list: all, error } = await ask(true, 0);
    if (!all) return setNotice(error);
    const url = URL.createObjectURL(new Blob(['\uFEFF', subscribersCsv(all.rows)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'askalert-newsletter-subscribers.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setNotice(all.rows.length < all.total ? `The file has the newest ${all.rows.length} of ${all.total}.` : `${all.rows.length} rows downloaded. This was recorded in the audit log.`);
  };

  const pages = list ? Math.max(1, Math.ceil(list.total / PAGE)) : 1;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Newsletter subscribers</h1>
        <p className="mt-2 text-sm text-muted-foreground">People who asked for AskAlert news on askalert.com and confirmed by email. Opening this list and downloading it are recorded.</p>
      </div>
      {notice ? <Notice tone="warning">{notice}</Notice> : null}
      {list ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([['Confirmed', list.counts.confirmed], ['Waiting for the link', list.counts.pending], ['Unsubscribed', list.counts.unsubscribed], ['Asked for app launch news', list.counts.app_launch]] as const).map(([label, n]) => (
            <div key={label} className="rounded-2xl border border-border bg-card p-4"><p className="text-xs font-semibold text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-extrabold tabular-nums">{n}</p></div>
          ))}
        </div>
      ) : null}
      <Panel title="The list" actions={<Button type="button" variant="secondary" className="min-h-11" disabled={!list?.total} onClick={() => void download()}>Download CSV</Button>}>
        <form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void show(0); }}>
          <div className="min-w-56 flex-1"><Input label="Search by email" value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} /></div>
          <label className="flex flex-col gap-1.5 text-sm font-medium">Status
            <select className="min-h-11 rounded-xl border border-border bg-card px-3" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              {Object.entries(STATUS_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <Button type="submit" className="min-h-11">Search</Button>
        </form>
        {!list ? <LoadingRows rows={5} label="Loading subscribers" /> : list.rows.length === 0 ? <p className="text-sm text-muted-foreground">No one yet.</p> : (
          <ul className="divide-y divide-border">
            {list.rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span className="break-all font-semibold">{r.email}</span>
                <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  {SOURCE_NAMES[r.source] ?? r.source} · {day(r.confirmed_at ?? r.consented_at)}
                  <StatusBadge status={r.status === 'confirmed' ? 'active' : r.status === 'pending' ? 'pending' : 'off'}>{STATUS_NAMES[r.status]}</StatusBadge>
                </span>
              </li>
            ))}
          </ul>
        )}
        {list && pages > 1 ? (
          <div className="mt-3 flex items-center gap-2">
            <Button type="button" variant="ghost" className="min-h-11" disabled={page === 0} onClick={() => void show(page - 1)}>Newer</Button>
            <span className="text-sm">Page {page + 1} of {pages}</span>
            <Button type="button" variant="ghost" className="min-h-11" disabled={page + 1 >= pages} onClick={() => void show(page + 1)}>Older</Button>
          </div>
        ) : null}
      </Panel>
    </div>
  );
}
