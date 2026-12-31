'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { PERSON_ID_WORDS as W, countOf } from '@askalert/core';
import { Button, Input, Select } from '@askalert/ui';
import { clubCsv, clubError, listSchema, type ClubBatches, type ClubList } from '../lib/club';
import { formatNairaFromKobo } from '../lib/format-naira';
import { paymentHref } from '../lib/payment-links';
import { clubAdminCall } from './club-admin-shared';
import { OrderEvidence } from './club-batch-panel';
import { UncollectedCase } from './club-uncollected';
import { DataTable, EmptyState, ErrorState, FilterBar, LoadingRows, Notice, Panel, StatusBadge, type Column } from './admin-ui';

type Row = ClubList['rows'][number];
const day = (value: unknown) => (typeof value === 'string' ? new Date(value).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }) : '');
const ORDER = [['reserved', 'Waiting for payment'], ['paid', 'Paid'], ['collected', 'Collected'], ['refund_due', 'Refund due'], ['uncollected', 'Not collected'], ['uncollected_closed', 'Not collected, closed'], ['refunded', 'Refunded'], ['released', 'Not paid']] as const;

/** Orders or members with filters, a page at a time, and the same rows as a file. The server decides which columns a role gets. */
export function ClubLists({ kind, data, side }: { kind: 'orders' | 'members'; data: ClubBatches; side: 'import' | 'export' }) {
  const blank: Record<string, string> = kind === 'orders' ? { batch: '', status: '', from: '', to: '' } : { side, level: '', search: '' };
  const [filter, setFilter] = useState(blank);
  const [page, setPage] = useState(1);
  const [state, setState] = useState<{ list: ClubList | null; error: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [record, setRecord] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const ask = useCallback(async (all: boolean) => {
    const sent = Object.fromEntries(Object.entries(filter).filter(([, v]) => v));
    const res = await clubAdminCall('admin_club_list', { p_kind: kind, p_filter: sent, p_page: page, p_export: all });
    const parsed = listSchema.safeParse(res.data);
    return parsed.success ? { list: parsed.data, error: null } : { list: null, error: clubError(res.error ?? '') };
  }, [filter, kind, page]);
  useEffect(() => {
    let live = true;
    void ask(false).then((found) => live && setState(found));
    return () => {
      live = false;
    };
  }, [ask]);
  const change = (key: string, value: string) => {
    setPage(1);
    setFilter({ ...filter, [key]: value });
  };
  const download = async () => {
    const { list, error } = await ask(true);
    if (!list) return setNotice(error);
    const url = URL.createObjectURL(new Blob(['\uFEFF', clubCsv(kind, list.rows)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `ivy-club-${kind}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setNotice(list.rows.length < list.total ? `The file has the newest ${list.rows.length} of ${list.total}. The limit is a setting.` : `${countOf(list.rows.length, 'row')} downloaded. This was recorded.`);
  };
  const list = state?.list;
  const opened = list?.rows.find((r) => r.id === open);
  const pages = list ? Math.max(1, Math.ceil(list.total / list.page_size)) : 1;

  const columns: Column<Row>[] = kind === 'orders' ? [
    { key: 'product', header: 'Product', primary: true, cell: (r) => <>{String(r.product)}{r.option ? `, ${String(r.option)}` : ''}</> },
    { key: 'units', header: 'Units', align: 'right', cell: (r) => String(r.units) },
    { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={String(r.status)}>{ORDER.find(([k]) => k === r.status)?.[1] ?? String(r.status)}</StatusBadge> },
    { key: 'ordered', header: 'Ordered', cell: (r) => day(r.ordered_at) },
    ...(list?.rows.some((r) => r.uncollected) ? [{ key: 'uncollected', header: 'Not collected', cell: (r: Row) => (r.uncollected ? <Button type="button" variant="ghost" className="min-h-11 px-2" onClick={() => setOpen(String(r.id))}>{r.status === 'uncollected' ? 'Decide' : 'See note'}</Button> : null) }] : []),
    ...(data.money ? [
      { key: 'total', header: 'Total', align: 'right' as const, cell: (r: Row) => (r.total_minor ? formatNairaFromKobo(Number(r.total_minor)) : '') },
      { key: 'more', header: 'Record', cell: (r: Row) => <span className="flex flex-wrap items-center gap-2">{r.payment_id ? <Link className="inline-flex min-h-11 items-center underline" href={paymentHref(String(r.payment_id))}>Payment</Link> : null}<Button type="button" variant="ghost" className="px-2" onClick={() => setRecord(String(r.id))}>Record</Button></span> },
    ] : []),
    { key: 'id', header: 'Order', cell: (r) => <code className="select-all break-all text-xs">{String(r.id)}</code> },
  ] : [
    { key: 'name', header: 'Name', primary: true, cell: (r) => <Link className="inline-flex min-h-11 items-center underline" href={`/users/detail/?id=${String(r.user_id)}`}>{String(r.name ?? 'No name')}</Link> },
    { key: 'club', header: W.staffClub, cell: (r) => <code className="select-all whitespace-nowrap text-xs">{String(r.member_code ?? '')}</code> },
    { key: 'user', header: W.staffUser, cell: (r) => <code className="select-all whitespace-nowrap text-xs">{String(r.user_code ?? '')}</code> },
    { key: 'level', header: 'Level', cell: (r) => (r.level === 'ivy' ? 'Ivy Club Member' : 'Member') },
    { key: 'joined', header: 'Joined', cell: (r) => day(r.joined_at) },
    { key: 'orders', header: 'Paid orders', align: 'right', cell: (r) => String(r.orders) },
  ];

  return (
    <div className="space-y-4">
      <FilterBar summary={list ? `${list.total} found` : undefined} onClear={JSON.stringify(filter) === JSON.stringify(blank) ? null : () => { setFilter(blank); setPage(1); }}>
        {kind === 'orders' ? (
          <>
            <Select label="Shipment" value={filter.batch} onChange={(event) => change('batch', event.target.value)} options={[{ value: '', label: 'All' }, ...data.batches.map((b) => ({ value: b.id, label: `${b.product_name} (${b.id.slice(0, 8)})` }))]} />
            <Select label="Status" value={filter.status} onChange={(event) => change('status', event.target.value)} options={[{ value: '', label: 'All' }, ...ORDER.map(([value, label]) => ({ value, label }))]} />
            <Input label="From" type="date" value={filter.from} onChange={(event) => change('from', event.target.value)} />
            <Input label="To" type="date" value={filter.to} onChange={(event) => change('to', event.target.value)} />
          </>
        ) : <><Input label="Membership ID or user ID" value={filter.search} maxLength={40} autoComplete="off" onChange={(event) => change('search', event.target.value)} /><Select label="Level" value={filter.level} onChange={(event) => change('level', event.target.value)} options={[{ value: '', label: 'All' }, { value: 'member', label: 'Member' }, { value: 'ivy', label: 'Ivy Club Member' }]} /></>}
      </FilterBar>
      {notice ? <Notice>{notice}</Notice> : null}
      <Panel title={kind === 'orders' ? 'Orders' : 'Members'} description={kind === 'orders' ? 'No names, phone numbers or emails, here or in the file.' : 'Names are on this screen only. The file has IDs: no names, phone numbers or emails.'} actions={<Button type="button" variant="secondary" disabled={!list?.total} onClick={() => void download()}>Download CSV</Button>}>
        {!state ? <LoadingRows /> : state.error ? <ErrorState message={state.error} onRetry={() => void ask(false).then(setState)} /> : !list?.rows.length ? <EmptyState title="Nothing found" /> : <DataTable caption={kind} columns={columns} rows={list.rows} rowKey={(r) => String(r.id ?? `${String(r.user_id)}:${String(r.side)}`)} />}
        {pages > 1 ? <nav aria-label="Pages" className="flex items-center justify-between gap-3 pt-4"><Button type="button" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page} of {pages}</span><Button type="button" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button></nav> : null}
      </Panel>
      {opened ? <UncollectedCase key={String(opened.id)} row={opened} onClose={() => setOpen(null)} onDone={(words) => { setOpen(null); setNotice(words); void ask(false).then(setState); }} /> : null}
      {record ? <OrderEvidence key={record} orderId={record} onClose={() => setRecord(null)} /> : null}
    </div>
  );
}
