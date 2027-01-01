'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Button, Select, Sheet } from '@askalert/ui';
import { vendorStatusLabel } from '@askalert/db';
import { useAdminStore } from '../../lib/admin-store';
import { canReviewVendors } from '../../lib/roles';
import { DESK_STATUSES, DOCUMENT_WORDS, loadVendorDesk, vendorHref, waitedText, type DeskStatus, type VendorDesk, type VendorLine } from '../../lib/vendor-desk';
import { identityCheckText, labelForSlug } from '../../lib/vendor-review';
import { DataTable, EmptyState, ErrorState, FilterChips, LoadingRows, Notice, PageHeader, Pagination, SearchField, StatusBadge, type Column } from '../admin-ui';
import { Avatar } from '../person-cards';
import { usePlaces } from '../supply/parts';
import { useSearchText, useUrlFilter } from '../url-filters';

const PAGE = 25;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }) : 'Not known');
const some = (slugs: string[], none: string) => (slugs.length === 0 ? none : `${slugs.slice(0, 2).map(labelForSlug).join(', ')}${slugs.length > 2 ? ` and ${slugs.length - 2} more` : ''}`);
const code = 'whitespace-nowrap rounded-full bg-card-muted px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground';

/** Documents, identity and checklist, in three short lines. Nothing for a role that may not see them. */
export function checkLines(v: VendorLine): string[] {
  if (v.checks_needed === null) return [];
  const papers = v.documents_missing ? `${v.documents_missing} missing` : DOCUMENT_WORDS[v.documents ?? 'none'];
  return [`Documents: ${papers}`, `Identity: ${identityCheckText(v.identity ?? 'self_declared')}`, `Checklist: ${v.checks_done ?? 0} of ${v.checks_needed}`];
}

const columns: ReadonlyArray<Column<VendorLine>> = [
  {
    key: 'name', header: 'Vendor', primary: true, className: 'min-w-64',
    cell: (v) => (
      <span className="flex items-start gap-3">
        <Avatar name={v.name} url={v.avatar_url} />
        <span className="min-w-0 space-y-1">
          <span className="block break-words">{v.name}</span>
          <span className="flex flex-wrap gap-1">{v.code ? <span className={code}>{v.code}</span> : null}{v.user_code ? <span className={code}>{v.user_code}</span> : null}</span>
        </span>
      </span>
    ),
  },
  {
    key: 'status', header: 'Status',
    cell: (v) => {
      const waited = waitedText(v.waiting_since);
      return <span className="block space-y-1"><StatusBadge status={v.status} tone={v.status === 'pending_review' ? 'accent' : v.status === 'suspended' ? 'danger' : undefined}>{vendorStatusLabel(v.status)}</StatusBadge>{waited ? <span className="block text-xs font-semibold text-muted-foreground">Waiting {waited}</span> : null}{v.changes_open ? <span className="block"><StatusBadge tone="warning">Changed after approval</StatusBadge></span> : null}</span>;
    },
  },
  { key: 'offer', header: 'Offers and areas', cell: (v) => <span className="block"><span className="block">{some(v.categories, 'No categories')}</span><span className="block text-xs text-muted-foreground">{some(v.areas, 'No areas')}</span></span> },
  { key: 'checks', header: 'Checks', cell: (v) => (checkLines(v).length ? checkLines(v).map((line) => <span key={line} className="block text-xs">{line}</span>) : <span className="text-xs text-muted-foreground">Not shown to your role</span>) },
  { key: 'sent', header: 'Sent in', cell: (v) => <span className="whitespace-nowrap">{day(v.submitted_at)}</span> },
  { key: 'plan', header: 'Plan', cell: (v) => v.plan ?? 'Free' },
  { key: 'work', header: 'Rating and jobs', cell: (v) => <span className="whitespace-nowrap">{v.rating.count ? `${v.rating.stars} (${v.rating.count})` : 'No ratings'}<span className="block text-xs text-muted-foreground">{v.jobs} {v.jobs === 1 ? 'job' : 'jobs'} done</span></span> },
  { key: 'active', header: 'Last active', cell: (v) => <span className="whitespace-nowrap">{day(v.last_active_at)}</span> },
];

export function VendorTable({ rows }: { rows: VendorLine[] }) {
  return <DataTable caption="Vendors" columns={columns} rows={rows} rowKey={(v) => v.id} rowHref={(v) => vendorHref(v.id)} />;
}

/** The real vendors, the longest waiting first. */
export function VendorQueue() {
  return <Suspense fallback={<LoadingRows />}><Queue /></Suspense>;
}

function Queue() {
  const { role } = useAdminStore();
  const sensitive = canReviewVendors(role);
  const { categories, areas } = usePlaces();
  const [rawStatus, setStatus] = useUrlFilter('status');
  const status: DeskStatus = DESK_STATUSES.find((s) => s === rawStatus) ?? 'all';
  const [type, setType] = useUrlFilter('type');
  const [category, setCategory] = useUrlFilter('category');
  const [area, setArea] = useUrlFilter('area');
  const [identity, setIdentity] = useUrlFilter('identity');
  const [documents, setDocuments] = useUrlFilter('documents');
  const [waiting, setWaiting] = useUrlFilter('waiting');
  const [sort, setSort] = useUrlFilter('sort');
  const [search, setSearch] = useSearchText();
  const [q, setQ] = useState(search);
  const [page, setPage] = useState(0);
  const [drawer, setDrawer] = useState(false);
  const [desk, setDesk] = useState<VendorDesk | null | 'failed'>(null);
  const turn = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setQ(search.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => setPage(0), [status, type, category, area, identity, documents, waiting, sort, q]);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const next = await loadVendorDesk({ status, type, category, area, identity, documents, waiting_days: waiting, sort, search: q, limit: PAGE, offset: page * PAGE });
    if (mine === turn.current) setDesk(next ?? 'failed');
  }, [status, type, category, area, identity, documents, waiting, sort, q, page]);
  useEffect(() => {
    void load();
  }, [load]);

  const used = [type, category, area, identity, documents, waiting, sort].filter(Boolean).length;
  const clear = () => {
    // One change to the address, not seven.
    setSearch('');
    window.history.replaceState(null, '', window.location.pathname + (status === 'all' ? '' : `?status=${status}`));
  };
  const data = desk && desk !== 'failed' ? desk : null;

  return (
    <div className="space-y-5">
      <PageHeader title="Vendors" description="Vendors who sent their profile in. The ones waiting longest come first." />
      {!sensitive ? <Notice>Your role sees the list and each profile. It does not see files, notes or the identity check.</Notice> : null}

      <FilterChips label="Status" value={status} onChange={(next) => setStatus(next === 'all' ? '' : next)}
        options={DESK_STATUSES.filter((value) => value !== 'changed' || sensitive).map((value) => ({ value, label: value === 'all' ? 'All' : value === 'changed' ? 'Changed after approval' : vendorStatusLabel(value), count: data?.counts[value] ?? 0 }))} />

      <div className="grid grid-cols-[1fr_auto] items-end gap-2">
        <SearchField label="Search" value={search} onChange={setSearch} placeholder="Name, VN number or user ID" />
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => setDrawer(true)}>Filters{used ? ` (${used})` : ''}</Button>
      </div>

      {desk === null ? <LoadingRows rows={5} label="Loading vendors" /> : desk === 'failed' ? <ErrorState message="The vendor list did not load." onRetry={() => void load()} />
        : desk.rows.length === 0 ? <EmptyState title="No vendors here" description="Try another status, or clear the search and filters." action={used || q ? <Button type="button" variant="secondary" onClick={clear}>Clear search and filters</Button> : undefined} />
          : <VendorTable rows={desk.rows} />}
      {data && data.total > PAGE ? <Pagination page={page} lastPage={Math.ceil(data.total / PAGE) - 1} onPrev={() => setPage((p) => p - 1)} onNext={() => setPage((p) => p + 1)} /> : null}

      <Sheet open={drawer} onOpenChange={setDrawer} title="Filters">
        <div className="space-y-4">
          <Select label="Order" value={sort} onChange={(e) => setSort(e.target.value)} options={[{ value: '', label: 'Longest waiting first' }, { value: 'newest', label: 'Newest first' }, { value: 'name', label: 'Name, A to Z' }]} />
          <Select label="Type" value={type} onChange={(e) => setType(e.target.value)} options={[{ value: '', label: 'All types' }, { value: 'individual', label: 'Person' }, { value: 'business', label: 'Registered business' }]} />
          <Select label="Category" value={category} onChange={(e) => setCategory(e.target.value)} options={[{ value: '', label: 'All categories' }, ...categories]} />
          <Select label="Area" value={area} onChange={(e) => setArea(e.target.value)} options={[{ value: '', label: 'All areas' }, ...areas]} />
          <Select label="Waiting at least" value={waiting} onChange={(e) => setWaiting(e.target.value)} options={[{ value: '', label: 'Any time' }, { value: '3', label: '3 days' }, { value: '7', label: '7 days' }, { value: '14', label: '14 days' }]} />
          {sensitive ? (
            <>
              <Select label="Identity check" value={identity} onChange={(e) => setIdentity(e.target.value)} options={[{ value: '', label: 'Any result' }, ...['manual', 'mismatch_final', 'mismatch', 'matched', 'self_declared'].map((value) => ({ value, label: identityCheckText(value) }))]} />
              <Select label="Documents" value={documents} onChange={(e) => setDocuments(e.target.value)} options={[{ value: '', label: 'Any' }, ...Object.entries(DOCUMENT_WORDS).map(([value, label]) => ({ value, label }))]} />
            </>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="secondary" className="min-h-11" onClick={clear}>Clear all</Button>
            <Button type="button" className="min-h-11" onClick={() => setDrawer(false)}>Show {data?.total ?? ''}</Button>
          </div>
        </div>
      </Sheet>
    </div>
  );
}
