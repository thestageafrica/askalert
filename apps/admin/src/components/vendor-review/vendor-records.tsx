'use client';

import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Button } from '@askalert/ui';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { RECORD_KINDS, loadVendorRecords, recordHref, recordsHref, vendorHref, type RecordKind, type VendorRecords } from '../../lib/vendor-desk';
import { formatWhen } from '../../lib/vendor-review';
import { EmptyState, ErrorState, LoadingRows, PageHeader, Pagination, Panel, StatusBadge } from '../admin-ui';
import { statusLabel } from '../../lib/status-tone';

const WORDS: Record<RecordKind, { title: string; about: string; none: string }> = {
  payments: { title: 'Payments', about: 'Payments on this vendor’s bookings and visits.', none: 'No payments yet.' },
  leads: { title: 'Leads', about: 'Every request that was sent to this vendor.', none: 'No request was sent to this vendor yet.' },
  requests: { title: 'Requests', about: 'Requests this vendor gave a price for.', none: 'This vendor has not given a price yet.' },
  bookings: { title: 'Bookings', about: 'Jobs booked with this vendor.', none: 'No bookings yet.' },
};
const PAGE = 25;

function useRecords(vendorId: string, kind: RecordKind, limit: number, page: number) {
  const [data, setData] = useState<VendorRecords | null | 'failed'>(null);
  const load = useCallback(async () => {
    setData(null);
    setData((await loadVendorRecords(vendorId, kind, limit, page * limit)) ?? 'failed');
  }, [vendorId, kind, limit, page]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, load };
}

function Rows({ kind, data }: { kind: RecordKind; data: VendorRecords }) {
  if (data.rows.length === 0) return <p className="text-sm text-muted-foreground">{WORDS[kind].none}</p>;
  return (
    <ul className="space-y-2">
      {data.rows.map((r) => (
        <li key={r.id}>
          <Link href={recordHref(kind, r.id)} className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-border/60 bg-card-muted/40 px-3.5 py-3 text-sm transition hover:border-orange-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
            <span className="min-w-0">
              <span className="block break-words font-semibold">{kind === 'payments' ? statusLabel(r.title) : r.title}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{r.code ? <span className="font-mono">{r.code}</span> : null} {formatWhen(r.at)}</span>
            </span>
            <span className="flex items-center gap-2">{typeof r.amount_minor === 'number' ? <span className="font-bold tabular-nums">{formatNairaFromKobo(r.amount_minor)}</span> : null}<StatusBadge status={r.status} /></span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The latest five of one kind, on the vendor's page. */
export function VendorRecordsPanel({ vendorId, kind }: { vendorId: string; kind: RecordKind }) {
  const { data, load } = useRecords(vendorId, kind, 5, 0);
  return (
    <Panel id={`vendor-${kind}`} title={WORDS[kind].title} description={WORDS[kind].about}
      actions={data && data !== 'failed' && data.total > 0 ? <Button href={recordsHref(vendorId, kind)} variant="secondary" className="min-h-11">See all {data.total}</Button> : null}>
      {data === null ? <LoadingRows rows={3} /> : data === 'failed' ? <ErrorState message="This did not load." onRetry={() => void load()} /> : <Rows kind={kind} data={data} />}
    </Panel>
  );
}

function VendorOnly({ vendorId, kind }: { vendorId: string; kind: RecordKind }) {
  const [page, setPage] = useState(0);
  const { data, load } = useRecords(vendorId, kind, PAGE, page);
  const ok = data && data !== 'failed' ? data : null;
  return (
    <div className="space-y-5">
      <PageHeader title={WORDS[kind].title} description={WORDS[kind].about} back={{ href: vendorHref(vendorId, kind), label: 'Back to the vendor' }}
        actions={<Button href={`/${kind === 'leads' ? 'requests' : kind}/`} variant="secondary" className="min-h-11">Clear the filter</Button>} />
      {ok ? <p className="text-sm font-semibold">Only <Link className="underline" href={vendorHref(vendorId)}>{ok.vendor ?? 'this vendor'}</Link>: {ok.total} in total.</p> : null}
      {data === null ? <LoadingRows /> : data === 'failed' ? <ErrorState message="The list did not load." onRetry={() => void load()} />
        : data.total === 0 ? <EmptyState title={WORDS[kind].none} /> : <Rows kind={kind} data={data} />}
      {ok && ok.total > PAGE ? <Pagination page={page} lastPage={Math.ceil(ok.total / PAGE) - 1} onPrev={() => setPage((p) => p - 1)} onNext={() => setPage((p) => p + 1)} /> : null}
    </div>
  );
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function Filtered({ kind, children }: { kind: RecordKind; children: ReactNode }) {
  const params = useSearchParams();
  const vendor = params.get('vendor') ?? '';
  const asked = params.get('kind');
  const now = RECORD_KINDS.find((k) => k === asked) ?? kind;
  return UUID.test(vendor) ? <VendorOnly key={`${vendor}:${now}`} vendorId={vendor} kind={now} /> : <>{children}</>;
}

/** An ordinary list page, or, with ?vendor=<id> in the address, only what belongs to that vendor. */
export function VendorFilter(props: { kind: RecordKind; children: ReactNode }) {
  return <Suspense fallback={<LoadingRows />}><Filtered {...props} /></Suspense>;
}
