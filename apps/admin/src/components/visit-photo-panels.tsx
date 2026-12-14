'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { z } from 'zod';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';

const deskSchema = z.object({
  settings: z.object({
    enabled: z.boolean(),
    opens_hours_before: z.number().int(),
    min_minutes_before: z.number().int(),
    validity_hours: z.number().int(),
    retake_limit: z.number().int(),
    retention_days: z.number().int(),
  }),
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
        and the privacy text are published and the virus scanner is working.
      </p>
      {data ? (
        <div className="mt-3 space-y-4">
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
              <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => setRule('none')}>
                No photo needed
              </Button>
              <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => setRule('required')}>
                Photo needed
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {notice ? <p role="status" className="mt-3 text-sm font-medium text-foreground">{notice}</p> : null}
    </section>
  );
}

/** 'This is not the person' reports, and the override for a visit that must go ahead. */
export function VisitPhotoReportsDesk() {
  const { data, notice, busy, run, setNotice } = useDesk();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [override, setOverride] = useState({ booking: '', reason: '' });

  async function view(checkId: string) {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const { data: res, error } = await sb.functions.invoke('visit-photo', { body: { check_id: checkId } });
    const url = (res as { url?: unknown } | null)?.url;
    if (error || typeof url !== 'string') { setNotice('The photo is not available.'); return; }
    setPhotos((p) => ({ ...p, [checkId]: url }));
  }

  return (
    <section className={sectionClass} aria-label="Visit photo reports">
      <h2 className="text-lg font-bold text-foreground">Visit photo: not the person</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        The booking is already cancelled and the refund waits under refund requests. Every photo view is recorded.
      </p>
      {data && data.reports.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Nothing waiting.</p> : null}
      <ul className="mt-3 space-y-3">
        {data?.reports.map((r) => (
          <li key={r.check_id} className="rounded-2xl border border-border p-3 text-sm">
            <p className="font-semibold text-foreground">
              {r.vendor_name ?? 'Vendor'} sent {r.visitor_first_name}
              {r.is_owner ? ' (owner)' : ''}
            </p>
            <p className="break-all text-muted-foreground">Booking {r.booking_id}</p>
            {photos[r.check_id] ? (
              // A short-lived private link: the image optimiser cannot fetch it.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photos[r.check_id]} alt="The photo the buyer reported" className="mt-2 max-w-60 rounded-xl" />
            ) : r.deleted ? (
              <p className="text-muted-foreground">The photo has been deleted.</p>
            ) : (
              <Button type="button" variant="secondary" className="mt-2 min-h-11" onClick={() => void view(r.check_id)}>
                View photo
              </Button>
            )}
            <label className="mt-2 block text-foreground">
              Review note
              <Input
                className="mt-1 min-h-11"
                maxLength={500}
                value={notes[r.check_id] ?? ''}
                onChange={(e) => setNotes((n) => ({ ...n, [r.check_id]: e.target.value }))}
              />
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              {[true, false].map((strike) => (
                <Button
                  key={String(strike)}
                  type="button"
                  variant={strike ? 'primary' : 'secondary'}
                  className="min-h-11"
                  disabled={busy}
                  onClick={() =>
                    void run('admin_review_visit_photo', { p_check_id: r.check_id, p_note: notes[r.check_id] ?? '', p_strike: strike }, 'Reviewed.')
                  }
                >
                  {strike ? 'Close with a strike' : 'Close without a strike'}
                </Button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-4 border-t border-border pt-3">
        <h3 className="text-sm font-bold text-foreground">Let a visit or job go ahead without a photo</h3>
        <label className="mt-2 block text-sm text-foreground">
          Booking ID
          <Input className="mt-1 min-h-11" value={override.booking} onChange={(e) => setOverride((o) => ({ ...o, booking: e.target.value.trim() }))} />
        </label>
        <label className="mt-2 block text-sm text-foreground">
          Reason
          <Input className="mt-1 min-h-11" maxLength={500} value={override.reason} onChange={(e) => setOverride((o) => ({ ...o, reason: e.target.value }))} />
        </label>
        <Button
          type="button"
          variant="secondary"
          className="mt-2 min-h-11"
          disabled={busy || !override.booking || override.reason.trim().length < 10}
          onClick={() => void run('admin_override_visit_photo', { p_booking_id: override.booking, p_reason: override.reason }, 'Override saved.')}
        >
          Override
        </Button>
      </div>
      {notice ? <p role="status" className="mt-3 text-sm font-medium text-foreground">{notice}</p> : null}
    </section>
  );
}
