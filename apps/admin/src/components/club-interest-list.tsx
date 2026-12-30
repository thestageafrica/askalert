'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import { PERSON_ID_WORDS as W, peopleCount } from '@askalert/core';
import { Button } from '@askalert/ui';
import { clubError } from '../lib/club';
import { formatNairaFromKobo } from '../lib/format-naira';
import { clubAdminCall } from './club-admin-shared';
import { DataTable, EmptyState, ErrorState, LoadingRows, Panel, StatusBadge, type Column } from './admin-ui';

export const interestSchema = z.object({
  page_size: z.number(), prices: z.boolean(), people: z.number(), units: z.number(), paid: z.number(),
  rows: z.array(z.object({
    user_id: z.string(), member_code: z.string().nullable(), user_code: z.string().nullable(), name: z.string(), units: z.number(),
    price_minor: z.number().nullable(), any_price: z.boolean(), at: z.string(), paid: z.boolean(),
  })),
});
type Interest = z.infer<typeof interestSchema>;
type Row = Interest['rows'][number];
const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

const COLUMNS = (prices: boolean): Column<Row>[] => [
  { key: 'name', header: 'Name', primary: true, cell: (r) => <Link className="inline-flex min-h-11 items-center underline" href={`/users/detail/?id=${r.user_id}`}>{r.name}</Link> },
  { key: 'club', header: W.staffClub, cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.member_code ?? 'Not a member yet'}</span> },
  { key: 'user', header: W.staffUser, cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.user_code}</span> },
  { key: 'units', header: 'Units', align: 'right', cell: (r) => r.units },
  ...(prices ? [{ key: 'price', header: 'Price they chose', align: 'right' as const, cell: (r: Row) => (r.any_price || r.price_minor === null ? 'Any price' : `Up to ${formatNairaFromKobo(r.price_minor)}`) }] : []),
  { key: 'at', header: 'Date', cell: (r) => day(r.at) },
  { key: 'paid', header: 'Paid', cell: (r) => <StatusBadge tone={r.paid ? 'success' : 'neutral'}>{r.paid ? 'Paid' : 'Not yet'}</StatusBadge> },
];

/** Who is interested in one shipment. It is loaded only when somebody opens it, because each look is written in the audit log. */
export function ClubInterestList({ batchId }: { batchId: string }) {
  const [page, setPage] = useState(0);
  const [state, setState] = useState<{ data: Interest | null; error: string | null } | null>(null);
  const load = useCallback(async () => {
    if (!page) return;
    const res = await clubAdminCall('admin_club_interest', { p_batch: batchId, p_page: page });
    const parsed = interestSchema.safeParse(res.data);
    setState(parsed.success ? { data: parsed.data, error: null } : { data: null, error: clubError(res.error ?? '') });
  }, [batchId, page]);
  useEffect(() => { void load(); }, [load]);
  const data = state?.data;
  const pages = data ? Math.max(1, Math.ceil(data.people / data.page_size)) : 1;
  return (
    <Panel title="Who is interested" description="Names and IDs only, no phone numbers or emails. Looking changes nothing in the shipment. The look is recorded."
      actions={<Button type="button" variant="secondary" aria-expanded={page > 0} onClick={() => { setPage(page ? 0 : 1); setState(null); }}>{page ? 'Hide' : 'Show'}</Button>}>
      {!page ? null : !state ? <LoadingRows /> : !data ? <ErrorState message={state.error ?? ''} onRetry={() => void load()} /> : data.people === 0 ? <EmptyState title="Nobody yet" /> : (
        <div className="space-y-3">
          <p className="text-sm font-semibold">{peopleCount(data.people)}, {data.units} {data.units === 1 ? 'unit' : 'units'}. {data.paid} paid.</p>
          <DataTable caption="Who is interested" columns={COLUMNS(data.prices)} rows={data.rows} rowKey={(r) => r.user_id} />
          {pages > 1 ? <nav aria-label="Pages" className="flex items-center justify-between gap-3"><Button type="button" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page} of {pages}</span><Button type="button" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button></nav> : null}
        </div>
      )}
    </Panel>
  );
}
