'use client';

import { RecordCode, RecordPeople } from './record-code';
import { Gate } from './gate';
import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { z } from 'zod';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';
import { ConfirmDialog, EmptyState, FILTER_FIELD_CLASS, KeyFacts, LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';

const deskSchema = z.object({
  settings: z.object({
    enabled: z.boolean(),
    opens_hours_before: z.number().int(),
    min_minutes_before: z.number().int(),
    validity_hours: z.number().int(),
    retake_limit: z.number().int(),
    retention_days: z.number().int(),
    scanner_enabled: z.boolean(),
  }),
  waiting: z.array(
    z.object({
      check_id: z.string(),
      booking_id: z.string(),
      status: z.enum(['awaiting_review', 'not_scanned']),
      sent_at: z.string().nullable(),
      visit_at: z.string().nullable(),
      visitor_first_name: z.string(),
      is_owner: z.boolean(),
      vendor_name: z.string().nullable(),
    }),
  ),
  reports: z.array(
    z.object({
      check_id: z.string(),
      booking_id: z.string(),
      reported_at: z.string().nullable(),
      visitor_first_name: z.string(),
      is_owner: z.boolean(),
      deleted: z.boolean(),
      vendor_name: z.string().nullable(),
    }),
  ),
  services_without: z.array(z.string()),
});
type Desk = z.infer<typeof deskSchema>;

const NUMBER_FIELDS = [
  ['opens_hours_before', 'Photo opens (hours before the visit)'],
  ['min_minutes_before', 'Latest send time (minutes before)'],
  ['validity_hours', 'A photo stays valid for (hours)'],
  ['retake_limit', 'Retakes per visit'],
  ['retention_days', 'Delete photos after (days)'],
] as const;

const sectionClass = 'rounded-2xl border border-border bg-card p-4';

function useDesk() {
  const [data, setData] = useState<Desk | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const res = await adminRpc(sb, 'admin_visit_photo_desk');
    const parsed = deskSchema.safeParse(res.data);
    if (!parsed.success) { setNotice('Could not load the visit photo settings.'); return; }
    setData(parsed.data);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const run = useCallback(
    async (fn: string, args: Record<string, unknown>, done: string) => {
      const sb = adminBrowserClient();
      if (!sb) { setNotice('Sign in required.'); return; }
      setBusy(true);
      setNotice(null);
      const { error } = await adminRpc(sb, fn, args);
      setBusy(false);
      if (error) {
        setNotice(
          error.message.includes('permission_denied') ? 'Your role cannot do this.'
            : error.message.includes('reason_required') ? 'Give a reason of at least 10 characters.'
              : error.message.includes('wrong_stage') ? 'That booking has no visit or job waiting.'
                : error.message.includes('entry_not_open') ? 'Someone already dealt with this one. Reload the page.'
                : 'Could not save. Check the values.',
        );
        return;
      }
      setNotice(done);
      await load();
    },
    [load],
  );

  return { data, notice, busy, run, setNotice };
}

/** The switch, the time limits and which services need no photo. */
export function VisitPhotoSettingsPanel({ locked }: { locked: boolean }) {
  const { data, notice, busy, run, setNotice } = useDesk();
  const [form, setForm] = useState<Record<string, string>>({});
  const [service, setService] = useState('');

  useEffect(() => {
    if (data) setForm(Object.fromEntries(NUMBER_FIELDS.map(([key]) => [key, String(data.settings[key])])));
  }, [data]);

  function saveNumbers() {
    const values: Record<string, number> = {};
    for (const [key] of NUMBER_FIELDS) {
      const n = Number(form[key]);
      if (!Number.isInteger(n) || n < 0) { setNotice('Use whole numbers.'); return; }
      values[key] = n;
    }
    void run('admin_set_visit_photo_settings', { p_settings: values }, 'Saved.');
  }

  function setRule(rule: 'required' | 'none') {
    const [category, slug] = service.trim().split('/');
    if (!category || !slug) { setNotice('Enter the service as category/service.'); return; }
    void run('admin_set_visit_photo_rule', { p_category_slug: category, p_service_slug: slug, p_rule: rule }, 'Saved.');
  }

  return (
    <section className={sectionClass} aria-label="Visit photo">
      <h2 className="text-lg font-bold text-foreground">Visit photo</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        A fresh photo of who is coming, shown to the buyer before the visit. Turn it on only after the vendor consent line
        and the privacy text are published.
      </p>
      {data ? (
        <div className="mt-3 space-y-4">
          <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-foreground">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={data.settings.scanner_enabled}
              disabled={locked || busy}
              onChange={(e) =>
                void run('admin_set_visit_photo_settings', { p_settings: { scanner_enabled: e.target.checked } }, 'Saved.')
              }
            />
            Use the virus scanner
          </label>
          <p className="text-sm text-muted-foreground">
            Off: each visit photo waits for you to approve it on the Visit photos page, and vendor documents are marked
            not scanned.
          </p>
          <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-foreground">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={data.settings.enabled}
              disabled={locked || busy}
              onChange={(e) => void run('admin_set_visit_photo_settings', { p_settings: { enabled: e.target.checked } }, 'Saved.')}
            />
            Require the visit photo
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            {NUMBER_FIELDS.map(([key, label]) => (
              <label key={key} className="block text-sm text-foreground">
                {label}
                <Input
                  inputMode="numeric"
                  className="mt-1 min-h-11"
                  disabled={locked}
                  value={form[key] ?? ''}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value.trim() }))}
                />
              </label>
            ))}
          </div>
          <Button type="button" className="min-h-11" disabled={locked || busy} onClick={saveNumbers}>
            Save times
          </Button>
          <div>
            <p className="text-sm text-foreground">
              Services with no photo: {data.services_without.length ? data.services_without.join(', ') : 'none'}
            </p>
            <label className="mt-2 block text-sm text-foreground">
              Service (category/service)
              <Input className="mt-1 min-h-11" value={service} onChange={(e) => setService(e.target.value)} />
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <Gate rpc="admin_set_visit_photo_rule"><Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => setRule('none')}>
                No photo needed
              </Button></Gate>
              <Gate rpc="admin_set_visit_photo_rule"><Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => setRule('required')}>
                Photo needed
              </Button></Gate>
            </div>
          </div>
        </div>
      ) : null}
      {notice ? <p role="status" className="mt-3 text-sm font-medium text-foreground">{notice}</p> : null}
    </section>
  );
}

type Pending = { title: string; description: string; label: string; danger?: boolean; fn: string; args: Record<string, unknown>; done: string };

const fmtWhen = (iso: string) =>
  new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' }).format(new Date(iso));

/** The photo box: a private link is fetched only when staff ask, and every view is recorded. */
function PhotoBox({ url, alt, deleted, onView }: { url?: string; alt: string; deleted?: boolean; onView: () => void }) {
  return (
    <div className="grid min-h-40 w-full place-items-center overflow-hidden rounded-2xl border border-border/70 bg-card-muted/50 sm:w-52">
      {url ? (
        // A short-lived private link: the image optimiser cannot fetch it.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={alt} className="h-full w-full object-cover" />
      ) : deleted ? (
        <p className="px-3 text-center text-xs text-muted-foreground">The photo has been deleted.</p>
      ) : (
        <Button type="button" variant="secondary" onClick={onView}>
          View photo
        </Button>
      )}
    </div>
  );
}

/** Photos waiting for a person, 'not the person' reports, and the override for a visit that must go ahead. */
export function VisitPhotoReportsDesk({ onCounts }: { onCounts?: (counts: { waiting: number; reports: number }) => void }) {
  const { data, notice, busy, run, setNotice } = useDesk();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [override, setOverride] = useState({ booking: '', reason: '' });
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    if (data) onCounts?.({ waiting: data.waiting.length, reports: data.reports.length });
  }, [data, onCounts]);

  async function view(checkId: string) {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const { data: res, error } = await sb.functions.invoke('visit-photo', { body: { check_id: checkId } });
    const url = (res as { url?: unknown } | null)?.url;
    if (error || typeof url !== 'string') { setNotice('The photo is not available.'); return; }
    setPhotos((p) => ({ ...p, [checkId]: url }));
  }

  const confirmPending = async () => {
    if (!pending) return;
    const p = pending;
    setPending(null);
    await run(p.fn, p.args, p.done);
  };

  return (
    <div className="space-y-5">
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      <Panel
        id="waiting"
        title="Waiting to be shown"
        description={
          data?.settings.scanner_enabled === false
            ? 'The virus scanner is off. Approve a photo to show it to the buyer, or refuse it so the vendor takes another. Every view and decision is recorded.'
            : 'The virus scanner is on. Photos here could not be scanned and are not shown to the buyer. Scan them again, or switch the scanner off in Settings to approve them yourself.'
        }
      >
        {!data ? (
          <LoadingRows rows={2} label="Loading photos" />
        ) : data.waiting.length === 0 ? (
          <EmptyState title="Nothing waiting" description="Photos that need a person show up here." />
        ) : (
          <ul className="space-y-3">
            {data.waiting.map((w) => (
              <li key={w.check_id} className="flex flex-col gap-4 rounded-2xl border border-border/70 bg-card p-4 sm:flex-row">
                <PhotoBox url={photos[w.check_id]} alt="The visit photo waiting for review" onView={() => void view(w.check_id)} />
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-extrabold">
                      {w.vendor_name ?? 'Vendor'} sent {w.visitor_first_name}
                      {w.is_owner ? ' (owner)' : ''}
                    </p>
                    <StatusBadge status={w.status}>{w.status === 'awaiting_review' ? 'Waiting for approval' : 'Not scanned'}</StatusBadge>
                  </div>
                  <KeyFacts
                    columns={2}
                    items={[
                      { label: 'Visit', value: w.visit_at ? fmtWhen(w.visit_at) : 'Job in progress' },
                      { label: 'Photo sent', value: w.sent_at ? fmtWhen(w.sent_at) : '—' },
                      { label: 'Booking', value: <><RecordCode id={w.booking_id} /> <RecordPeople id={w.booking_id} /></> },
                    ]}
                  />
                  <div className="flex flex-wrap gap-2">
                    {w.status === 'awaiting_review' ? (
                      <>
                        <Gate rpc="admin_decide_visit_photo"><Button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            setPending({
                              title: 'Show this photo to the buyer?',
                              description: 'The buyer can see it straight away. This decision is recorded.',
                              label: 'Approve',
                              fn: 'admin_decide_visit_photo',
                              args: { p_check_id: w.check_id, p_approve: true },
                              done: 'Approved. The buyer can see it now.',
                            })
                          }
                        >
                          Approve
                        </Button></Gate>
                        <Gate rpc="admin_decide_visit_photo"><Button
                          type="button"
                          variant="secondary"
                          disabled={busy}
                          onClick={() =>
                            setPending({
                              title: 'Refuse this photo?',
                              description: 'The vendor is asked to take a new one. This decision is recorded.',
                              label: 'Refuse',
                              danger: true,
                              fn: 'admin_decide_visit_photo',
                              args: { p_check_id: w.check_id, p_approve: false },
                              done: 'Refused. The vendor is asked for a new one.',
                            })
                          }
                        >
                          Refuse
                        </Button></Gate>
                      </>
                    ) : (
                      <Gate rpc="admin_rescan_visit_photo"><Button type="button" disabled={busy} onClick={() => void run('admin_rescan_visit_photo', { p_check_id: w.check_id }, 'Sent to the scanner again.')}>
                        Scan again
                      </Button></Gate>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        id="reports"
        title="Visit photo: not the person"
        description="The booking is already cancelled and the refund waits under refund requests. Every photo view is recorded."
      >
        {!data ? (
          <LoadingRows rows={1} label="Loading reports" />
        ) : data.reports.length === 0 ? (
          <EmptyState title="No reports" description="When a buyer says the person is not who was sent, it shows up here." />
        ) : (
          <ul className="space-y-3">
            {data.reports.map((r) => (
              <li key={r.check_id} className="flex flex-col gap-4 rounded-2xl border border-danger/30 bg-card p-4 sm:flex-row">
                <PhotoBox url={photos[r.check_id]} alt="The photo the buyer reported" deleted={r.deleted} onView={() => void view(r.check_id)} />
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-extrabold">
                      {r.vendor_name ?? 'Vendor'} sent {r.visitor_first_name}
                      {r.is_owner ? ' (owner)' : ''}
                    </p>
                    <StatusBadge tone="danger">Reported</StatusBadge>
                  </div>
                  <KeyFacts
                    columns={2}
                    items={[
                      { label: 'Reported', value: r.reported_at ? fmtWhen(r.reported_at) : '—' },
                      { label: 'Booking', value: <><RecordCode id={r.booking_id} /> <RecordPeople id={r.booking_id} /></> },
                    ]}
                  />
                  <label className="block text-sm font-medium">
                    Review note
                    <input
                      className={`${FILTER_FIELD_CLASS} mt-1.5`}
                      maxLength={500}
                      value={notes[r.check_id] ?? ''}
                      onChange={(e) => setNotes((n) => ({ ...n, [r.check_id]: e.target.value }))}
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {[true, false].map((strike) => (
                      <Gate key={String(strike)} rpc="admin_review_visit_photo"><Button
                        type="button"
                        variant={strike ? 'primary' : 'secondary'}
                        disabled={busy}
                        onClick={() =>
                          setPending({
                            title: strike ? 'Close with a strike?' : 'Close without a strike?',
                            description: strike ? 'The vendor gets a strike on their record.' : 'The report is closed and the vendor gets no strike.',
                            label: strike ? 'Close with a strike' : 'Close without a strike',
                            danger: strike,
                            fn: 'admin_review_visit_photo',
                            args: { p_check_id: r.check_id, p_note: notes[r.check_id] ?? '', p_strike: strike },
                            done: 'Reviewed.',
                          })
                        }
                      >
                        {strike ? 'Close with a strike' : 'Close without a strike'}
                      </Button></Gate>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel id="override" title="Let a visit or job go ahead without a photo" description="Use this only when the visit must go ahead. The reason is kept on the record." tone="warning">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            Booking ID
            <input className={`${FILTER_FIELD_CLASS} mt-1.5`} value={override.booking} onChange={(e) => setOverride((o) => ({ ...o, booking: e.target.value.trim() }))} />
          </label>
          <label className="block text-sm font-medium">
            Reason (at least 10 characters)
            <input className={`${FILTER_FIELD_CLASS} mt-1.5`} maxLength={500} value={override.reason} onChange={(e) => setOverride((o) => ({ ...o, reason: e.target.value }))} />
          </label>
        </div>
        <Gate rpc="admin_override_visit_photo"><Button
          type="button"
          variant="secondary"
          className="mt-3"
          disabled={busy || !override.booking || override.reason.trim().length < 10}
          onClick={() =>
            setPending({
              title: 'Let this go ahead without a photo?',
              description: 'The booking skips the visit photo check. This is recorded.',
              label: 'Override',
              danger: true,
              fn: 'admin_override_visit_photo',
              args: { p_booking_id: override.booking, p_reason: override.reason },
              done: 'Override saved.',
            })
          }
        >
          Override
        </Button></Gate>
      </Panel>

      <ConfirmDialog
        open={pending !== null}
        busy={busy}
        danger={pending?.danger}
        title={pending?.title ?? ''}
        description={pending?.description}
        confirmLabel={pending?.label ?? 'Confirm'}
        onCancel={() => setPending(null)}
        onConfirm={() => void confirmPending()}
      />
    </div>
  );
}
