'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, Input } from '@askalert/ui';
import { z } from 'zod';
import { adminRpc } from '../lib/admin-rpc';
import { useAdminStore } from '../lib/admin-store';
import { can } from '../lib/permissions';
import { adminBrowserClient } from '../lib/supabase-browser';
import { LoadingRows, Notice, PageHeader, Panel } from './admin-ui';

export const ratingRowSchema = z.object({
  id: z.string(), rating: z.number().int(), tags: z.array(z.string()), comment: z.string(), reply: z.string().nullable(), at: z.string(), vendor: z.string(), vendor_profile_id: z.string(),
  booking_id: z.string().nullable(), disputed: z.boolean(), checked: z.boolean(), hidden: z.boolean(), hidden_reason: z.string().nullable(),
});
export type RatingRow = z.infer<typeof ratingRowSchema>;
type Act = (row: RatingRow, action: 'hide' | 'show' | 'keep', reason: string) => void;

const FILTERS = [['flagged', 'After a dispute'], ['hidden', 'Hidden'], ['all', 'All']] as const;
type Filter = (typeof FILTERS)[number][0];

export function RatingItem({ row, editable, act }: { row: RatingRow; editable: boolean; act: Act }) {
  const [reason, setReason] = useState('');
  return (
    <li className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-sm font-semibold">
        {row.rating} out of 5 for <Link className="underline" href={`/vendors/detail/?id=${row.vendor_profile_id}`}>{row.vendor}</Link>
        <span className="font-normal text-muted-foreground"> · {new Date(row.at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' })}</span>
      </p>
      <p className="text-xs font-semibold text-muted-foreground">
        {[row.disputed ? 'The booking had a dispute' : '', row.checked ? 'Checked by staff' : '', row.hidden ? `Hidden: ${row.hidden_reason ?? ''}` : ''].filter(Boolean).join(' · ') || 'Shown'}
      </p>
      {row.tags.length ? <p className="text-xs text-muted-foreground">{row.tags.map((t) => t.replaceAll('_', ' ')).join(', ')}</p> : null}
      {row.comment ? <p className="whitespace-pre-line break-words text-sm">{row.comment}</p> : null}
      {row.reply ? <p className="break-words rounded-xl bg-card-muted p-2 text-sm">Vendor: {row.reply}</p> : null}
      {editable ? (
        <div className="flex flex-wrap items-end gap-2">
          {row.hidden ? <Button type="button" variant="secondary" className="min-h-11" onClick={() => act(row, 'show', '')}>Show again</Button> : (
            <>
              {row.disputed && !row.checked ? <Button type="button" className="min-h-11" onClick={() => act(row, 'keep', '')}>Keep it</Button> : null}
              <Input label="Reason to hide" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
              <Button type="button" variant="secondary" className="min-h-11" disabled={reason.trim().length < 5} onClick={() => act(row, 'hide', reason.trim())}>Hide</Button>
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}

export function RatingsView() {
  const { role } = useAdminStore();
  const [filter, setFilter] = useState<Filter>('flagged');
  const [rows, setRows] = useState<RatingRow[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const { data, error } = await adminRpc(client, 'admin_list_reviews', { p_filter: filter });
    const parsed = z.array(ratingRowSchema).safeParse(data);
    if (error || !parsed.success) return setNotice(error?.message.includes('permission_denied') ? 'Your role cannot see this.' : 'Could not read the list.');
    setRows(parsed.data);
  }, [filter]);
  useEffect(() => {
    setRows(null);
    void load();
  }, [load]);

  const act: Act = (row, action, reason) => {
    const client = adminBrowserClient();
    if (!client) return;
    void adminRpc(client, 'admin_moderate_review', { p_review_id: row.id, p_action: action, p_reason: reason || null }).then(async ({ error }) => {
      setNotice(error ? 'That did not work. Reload and try again.' : action === 'hide' ? 'Hidden. It no longer counts in the average.' : action === 'show' ? 'Shown again. It counts in the average.' : 'Kept as it is.');
      await load();
    });
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Ratings" description="Ratings left after a disputed booking wait here for a look. Hide one only when it is abusive or false, not because it is low." />
      {notice ? <Notice>{notice}</Notice> : null}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        {FILTERS.map(([value, label]) => <Button key={value} type="button" variant={filter === value ? 'primary' : 'secondary'} className="min-h-11" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</Button>)}
      </div>
      <Panel title={rows ? `${rows.length} shown` : 'Ratings'}>
        {rows === null ? <LoadingRows /> : rows.length === 0 ? <p className="text-sm text-muted-foreground">Nothing here.</p> : (
          <ul className="space-y-3">{rows.map((row) => <RatingItem key={row.id} row={row} editable={can(role, 'admin_moderate_review')} act={act} />)}</ul>
        )}
      </Panel>
    </div>
  );
}
