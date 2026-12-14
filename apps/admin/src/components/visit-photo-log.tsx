'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { z } from 'zod';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';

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
    <section className="rounded-2xl border border-border bg-card p-4" aria-label="Visit photo log">
      <h2 className="text-lg font-bold text-foreground">Photo log</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Who was sent to each visit. The image is deleted after the number of days set in Settings; this record stays. Every
        photo view is recorded.
      </p>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(e) => { e.preventDefault(); void load(search.trim(), 0); }}
      >
        <label className="block min-w-56 flex-1 text-sm text-foreground">
          Reference ID, booking ID or vendor
          <Input className="mt-1 min-h-11" value={search} maxLength={80} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <Button type="submit" className="min-h-11">Search</Button>
      </form>
      {notice ? <p role="status" className="mt-3 text-sm font-medium text-foreground">{notice}</p> : null}
      {rows && rows.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No visit photos.</p> : null}
      <ul className="mt-3 space-y-3">
        {rows?.slice(0, PAGE).map((r) => (
          <li key={r.check_id} className="rounded-2xl border border-border p-3 text-sm">
            <p className="font-semibold text-foreground">
              {r.service ?? 'Job'} · {STATUS_WORDS[r.status] ?? r.status}
              {r.approved_by_staff ? ' (checked by staff)' : ''}
            </p>
            <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
              {[
                ['Buyer', r.buyer_name ?? '—'],
                ['Vendor', r.vendor_name ?? '—'],
                ['Person coming', `${r.visitor_first_name}${r.is_owner ? ' (owner)' : ''}`],
                [r.visit_kind === 'inspection' ? 'Inspection visit' : 'Job visit', when(r.visit_at)],
                ['Photo taken', when(r.taken_at)],
                ['Buyer answered', when(r.buyer_response_at)],
                ['Inspection fee', naira(r.inspection_fee_minor)],
                ['Job price', naira(r.job_price_minor)],
                ['Reference ID', r.request_ref ?? '—'],
                ['Booking', `${r.booking_id}${r.booking_stage ? ` (${r.booking_stage.replace(/_/g, ' ')})` : ''}`],
              ].map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="break-words text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
            {r.deleted_at ? (
              <p className="mt-2 text-muted-foreground">Image deleted {when(r.deleted_at)}.</p>
            ) : photos[r.check_id] ? (
              // A short-lived private link: the image optimiser cannot fetch it.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photos[r.check_id]} alt="The visit photo" className="mt-2 max-w-60 rounded-xl" />
            ) : (
              <Button type="button" variant="secondary" className="mt-2 min-h-11" onClick={() => void view(r.check_id)}>
                View photo
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex gap-2">
        {offset > 0 ? (
          <Button type="button" variant="secondary" className="min-h-11" onClick={() => void load(search.trim(), Math.max(offset - PAGE, 0))}>
            Newer
          </Button>
        ) : null}
        {rows && rows.length > PAGE ? (
          <Button type="button" variant="secondary" className="min-h-11" onClick={() => void load(search.trim(), offset + PAGE)}>
            Older
          </Button>
        ) : null}
      </div>
    </section>
  );
}
