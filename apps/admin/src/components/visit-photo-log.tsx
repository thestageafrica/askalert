'use client';

import { RecordCode, RecordPeople } from './record-code';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { z } from 'zod';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';
import { EmptyState, FILTER_FIELD_CLASS, KeyFacts, LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';

const rowSchema = z.object({
  check_id: z.string(),
  booking_id: z.string(),
  request_ref: z.string().nullable(),
  service: z.string().nullable(),
  booking_stage: z.string().nullable(),
  visit_kind: z.enum(['inspection', 'service']),
  visit_at: z.string().nullable(),
  inspection_fee_minor: z.number().int().nullable(),
  job_price_minor: z.number().int().nullable(),
  buyer_name: z.string().nullable(),
  vendor_name: z.string().nullable(),
  visitor_first_name: z.string(),
  is_owner: z.boolean(),
  status: z.string(),
  taken_at: z.string(),
  buyer_response_at: z.string().nullable(),
  approved_by_staff: z.boolean(),
  deleted_at: z.string().nullable(),
});
type Row = z.infer<typeof rowSchema>;

const PAGE = 50;

const STATUS_WORDS: Record<string, string> = {
  pending: 'Started, not sent',
  scanning: 'Being scanned',
  awaiting_review: 'Waiting for approval',
  not_scanned: 'Not scanned',
  sent: 'Shown to the buyer',
  buyer_confirmed: 'Buyer confirmed the person',
  buyer_rejected: 'Buyer said it is not the person',
  expired: 'Replaced or refused',
};

const when = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' }).format(new Date(iso)) : '—';
const naira = (minor: number | null) =>
  minor ? new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(minor / 100) : '—';

/** Every visit photo with the job and the two people, for oversight. */
export function VisitPhotoLog() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Record<string, string>>({});

  const load = useCallback(async (q: string, from: number) => {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const res = await adminRpc(sb, 'admin_visit_photo_log', { p_search: q || null, p_offset: from });
    const parsed = z.array(rowSchema).safeParse(res.data);
    if (!parsed.success) { setNotice('Could not load the photo log.'); return; }
    setNotice(null);
    setRows(parsed.data);
    setOffset(from);
  }, []);

  useEffect(() => { void load('', 0); }, [load]);

  async function view(checkId: string) {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const { data, error } = await sb.functions.invoke('visit-photo', { body: { check_id: checkId } });
    const url = (data as { url?: unknown } | null)?.url;
    if (error || typeof url !== 'string') { setNotice('The photo is not available.'); return; }
    setPhotos((p) => ({ ...p, [checkId]: url }));
  }

  return (
    <Panel
      id="photo-log"
      title="Photo log"
      description="Who was sent to each visit. The image is deleted after the number of days set in Settings; this record stays. Every photo view is recorded."
    >
      <div className="space-y-4">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => { e.preventDefault(); void load(search.trim(), 0); }}
        >
          <label className="block min-w-56 flex-1 text-sm font-medium">
            Reference ID, booking ID or vendor
            <input className={`${FILTER_FIELD_CLASS} mt-1.5`} type="search" value={search} maxLength={80} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <Button type="submit">Search</Button>
        </form>
        {notice ? <Notice tone="info">{notice}</Notice> : null}
        {rows === null && !notice ? <LoadingRows rows={3} label="Loading the photo log" /> : null}
        {rows && rows.length === 0 ? <EmptyState title="No visit photos" description="Photos appear here once vendors send them." /> : null}
        <ul className="space-y-3">
          {rows?.slice(0, PAGE).map((r) => (
            <li key={r.check_id} className="rounded-2xl border border-border/70 bg-card p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="font-extrabold">
                  {r.service ?? 'Job'}
                  {r.approved_by_staff ? <span className="ml-2 text-xs font-semibold text-muted-foreground">(checked by staff)</span> : null}
                </p>
                <StatusBadge status={r.status}>{STATUS_WORDS[r.status] ?? r.status}</StatusBadge>
              </div>
              <div className="mt-3">
                <KeyFacts
                  columns={3}
                  items={[
                    { label: 'Buyer', value: <>{r.buyer_name ?? '—'} <RecordPeople id={r.booking_id} only="buyer" /></> },
                    { label: 'Vendor', value: <>{r.vendor_name ?? '—'} <RecordPeople id={r.booking_id} only="vendor" /></> },
                    { label: 'Person coming', value: `${r.visitor_first_name}${r.is_owner ? ' (owner)' : ''}` },
                    { label: r.visit_kind === 'inspection' ? 'Inspection visit' : 'Job visit', value: when(r.visit_at) },
                    { label: 'Photo taken', value: when(r.taken_at) },
                    { label: 'Buyer answered', value: when(r.buyer_response_at) },
                    { label: 'Inspection fee', value: naira(r.inspection_fee_minor) },
                    { label: 'Job price', value: naira(r.job_price_minor) },
                    { label: 'Reference ID', value: r.request_ref ?? '—' },
                    { label: 'Booking', value: <span className="break-all font-mono text-xs"><RecordCode id={r.booking_id} />{r.booking_stage ? ` (${r.booking_stage.replace(/_/g, ' ')})` : ''}</span> },
                  ]}
                />
              </div>
              <div className="mt-3">
                {r.deleted_at ? (
                  <p className="text-xs text-muted-foreground">Image deleted {when(r.deleted_at)}.</p>
                ) : photos[r.check_id] ? (
                  // A short-lived private link: the image optimiser cannot fetch it.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photos[r.check_id]} alt="The visit photo" className="max-w-60 rounded-xl" />
                ) : (
                  <Button type="button" variant="secondary" onClick={() => void view(r.check_id)}>
                    View photo
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          {offset > 0 ? (
            <Button type="button" variant="secondary" onClick={() => void load(search.trim(), Math.max(offset - PAGE, 0))}>
              Newer
            </Button>
          ) : null}
          {rows && rows.length > PAGE ? (
            <Button type="button" variant="secondary" onClick={() => void load(search.trim(), offset + PAGE)}>
              Older
            </Button>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
