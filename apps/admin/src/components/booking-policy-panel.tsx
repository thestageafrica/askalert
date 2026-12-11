'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';
import { POLICY_GROUPS, buildPolicyPatch, policyRowSchema, type PolicyEdits, type PolicyRow } from '../lib/booking-policy';

type TableReader = {
  from: (table: string) => {
    select: (cols: string) => { eq: (col: string, value: string) => { maybeSingle: () => Promise<{ data: unknown; error: unknown }> } };
  };
};

/** The booking rules (timings, limits and refund shares). Only a super admin can save; every save is audited. */
export function BookingPolicyPanel({ locked }: { locked: boolean }) {
  const [current, setCurrent] = useState<PolicyRow | null>(null);
  const [edits, setEdits] = useState<PolicyEdits>({});
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) {
      setNotice('Supabase is not configured.');
      return;
    }
    const { data, error } = await (sb as unknown as TableReader).from('booking_policy_settings').select('*').eq('id', 'default').maybeSingle();
    const parsed = policyRowSchema.safeParse(data);
    if (error || !parsed.success) {
      setNotice('The booking rules could not be loaded.');
      return;
    }
    setCurrent(parsed.data);
    setEdits({});
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!current) return;
    if (!note.trim()) {
      setNotice('Add a reason before saving. It goes in the audit log.');
      return;
    }
    const built = buildPolicyPatch(current, edits);
    if (!built.ok) {
      setNotice(built.error);
      return;
    }
    if (Object.keys(built.patch).length === 0) {
      setNotice('Nothing has changed.');
      return;
    }
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    setNotice(null);
    const { error } = await adminRpc(sb, 'admin_update_booking_policy', { p_patch: built.patch, p_note: note.trim() });
    setBusy(false);
    if (error) {
      setNotice(error.message.includes('permission_denied') ? 'Only a super admin can change the booking rules.' : 'Could not save the booking rules.');
      return;
    }
    setNote('');
    setNotice('Saved. New bookings and timers use the new values.');
    void load();
  }

  if (!current) {
    return (
      <section className="space-y-2 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-extrabold text-foreground">Booking rules</h2>
        <p className="text-sm text-muted-foreground">{notice ?? 'Loading…'}</p>
      </section>
    );
  }

  const value = (key: string) => (key in edits ? edits[key] : current[key]);

  return (
    <section className="space-y-5 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold text-foreground">Booking rules</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Timings, limits and refund shares for visits, reschedules, cancellations and missed visits. Changing them needs no release.
        </p>
      </div>
      {POLICY_GROUPS.map((group) => (
        <div key={group.title} className="space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{group.title}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {group.fields.map((field) => (
              <div key={field.key} className="space-y-1">
                {field.kind === 'number' ? (
                  <Input
                    label={`${field.label} (${field.unit})`}
                    hint={field.hint}
                    type="number"
                    inputMode="decimal"
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    disabled={locked}
                    value={String(value(field.key) ?? '')}
                    onChange={(event) => setEdits((e) => ({ ...e, [field.key]: event.target.value }))}
                  />
                ) : field.kind === 'switch' ? (
                  <label className="flex min-h-11 items-start gap-3 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1 h-5 w-5"
                      disabled={locked}
                      checked={value(field.key) === true}
                      onChange={(event) => setEdits((e) => ({ ...e, [field.key]: event.target.checked }))}
                    />
                    <span>
                      <span className="font-medium">{field.label}</span>
                      <span className="block text-muted-foreground">{field.hint}</span>
                    </span>
                  </label>
                ) : (
                  <label className="flex flex-col gap-1.5 text-sm">
                    <span className="font-medium">{field.label}</span>
                    <select
                      disabled={locked}
                      value={String(value(field.key) ?? '')}
                      onChange={(event) => setEdits((e) => ({ ...e, [field.key]: event.target.value }))}
                      className="min-h-11 rounded-xl border border-border bg-surface px-3 text-base text-navy-900 dark:bg-navy-900 dark:text-surface"
                    >
                      {field.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <span className="text-muted-foreground">{field.hint}</span>
                  </label>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
      <Input
        label="Reason for the change"
        hint="Required. It is saved in the audit log."
        value={note}
        maxLength={200}
        disabled={locked}
        onChange={(event) => setNote(event.target.value)}
      />
      {notice ? <p className="text-sm text-muted-foreground" role="status">{notice}</p> : null}
      <Button type="button" disabled={locked || busy} loading={busy} onClick={() => void save()} className="min-h-11">
        Save booking rules
      </Button>
      {locked ? <p className="text-xs text-muted-foreground">Only a super admin can change these.</p> : null}
    </section>
  );
}
