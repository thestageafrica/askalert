'use client';

import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { Button, Input } from '@askalert/ui';
import { formatNairaFromKobo } from '../lib/format-naira';
import { clubError, nairaToKobo, type ClubOverview } from '../lib/club';
import { clubAdminCall } from './club-admin-shared';
import { FormSection, LongText, SaveBar, useUnsaved } from './club-form';
import { Notice, Panel } from './admin-ui';

/** The words at the top of the members' page, the joining fee, and pickup. Super admin only. */
export function ClubSettings({ side, overview, onSaved }: { side: 'import' | 'export'; overview: ClubOverview; onSaved: () => Promise<void> }) {
  const [base, setBase] = useState({ headline: overview.headline, intro: overview.intro, fee: String(overview.join_fee_minor / 100), pickup: overview.pickup_info ?? '', reserve: String(overview.refund_reserve_pct ?? 10), reason: '' });
  const [form, setForm] = useState(base);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(base);
  const page = form.headline !== base.headline || form.intro !== base.intro || form.fee !== base.fee;
  const pickup = form.pickup !== base.pickup || form.reserve !== base.reserve;
  useUnsaved(dirty);
  const save = async () => {
    const fee = nairaToKobo(form.fee);
    const wrong = [
      form.headline.trim().length < 3 ? 'Headline: at least 3 characters.' : '', fee === null ? 'Joining fee: whole naira, or 0.' : '',
      !/^\d{1,2}$/.test(form.reserve.trim()) ? 'Refund reserve: 0 to 99 percent.' : '', page && form.reason.trim().length < 5 ? 'Reason: at least 5 characters.' : '',
    ].filter(Boolean);
    setErrors(wrong);
    if (wrong.length) return;
    setBusy(true);
    const first = page ? await clubAdminCall('admin_save_club_settings', { p_side: side, p_headline: form.headline, p_intro: form.intro, p_join_fee_minor: fee, p_reason: form.reason }) : null;
    const second = !first?.error && pickup ? await clubAdminCall('admin_save_club_pickup', { p_info: form.pickup, p_reserve_pct: Number(form.reserve) }) : null;
    setBusy(false);
    const error = first?.error ?? second?.error;
    if (error) return setErrors([clubError(error)]);
    setBase({ ...form, reason: '' });
    setForm({ ...form, reason: '' });
    await onSaved();
  };
  return (
    <Panel title="Page text, fee and pickup">
      <form className="space-y-6" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <FormSection title="Home card and joining card">
          <Input label="Headline" value={form.headline} maxLength={120} onChange={(event) => setForm({ ...form, headline: event.target.value })} />
          <Input label="Joining fee, naira" inputMode="numeric" hint="Taken once from credit. 0 is free." value={form.fee} onChange={(event) => setForm({ ...form, fee: event.target.value })} />
          <LongText label="Introduction" value={form.intro} max={600} rows={3} onChange={(intro) => setForm({ ...form, intro })} />
          <Input label="Reason for a change of text or fee" value={form.reason} maxLength={200} onChange={(event) => setForm({ ...form, reason: event.target.value })} />
        </FormSection>
        {side === 'import' ? (
          <FormSection title="Pickup and refunds">
            <LongText label="Pickup place and hours" hint="Shown with the pickup code." value={form.pickup} max={500} rows={3} onChange={(text) => setForm({ ...form, pickup: text })} />
            <Input label="Refund reserve, percent" type="number" min={0} max={99} hint="A warning shows when a shipment’s balance falls below it." value={form.reserve} onChange={(event) => setForm({ ...form, reserve: event.target.value })} />
          </FormSection>
        ) : null}
        <SaveBar dirty={dirty} busy={busy} errors={errors} />
      </form>
    </Panel>
  );
}

/** The city in "Arrived at the … hub" and "collect in …". Super admin only, and each change is recorded. */
export function ClubHub({ hub, onSaved }: { hub: string; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(hub);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const res = await clubAdminCall('admin_save_club_hub', { p_name: name, p_reason: reason });
    setBusy(false);
    setNotice(res.error ? clubError(res.error) : 'Saved. New messages and the members’ pages use it now. Messages already sent keep the old name.');
    if (res.error) return;
    setReason('');
    await onSaved();
  };
  return (
    <Panel title="Pickup hub" description="The city members read, for example “Arrived at the Lagos hub”. The address is under Pickup and refunds.">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <Input label="City of the hub" value={name} maxLength={40} onChange={(event) => setName(event.target.value)} />
        <Input label="Reason" value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
        <div className="sm:col-span-2"><Button type="submit" loading={busy} disabled={name.trim() === hub || name.trim().length < 2 || reason.trim().length < 5}>Save hub</Button></div>
        {notice ? <Notice className="sm:col-span-2">{notice}</Notice> : null}
      </form>
    </Panel>
  );
}

export function ClubTesters({ count, onSaved }: { count: number; onSaved: () => Promise<void> }) {
  const [user, setUser] = useState('');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const send = async (on: boolean) => {
    const res = await clubAdminCall('admin_set_club_tester', { p_user_id: user.trim(), p_on: on, p_reason: reason });
    setNotice(res.error ? clubError(res.error) : on ? 'Added.' : 'Removed.');
    if (!res.error) await onSaved();
  };
  const ready = /^[0-9a-f-]{36}$/i.test(user.trim()) && reason.trim().length >= 5;
  return (
    <Panel title="Testers" description={`${count} now. Testers see the club while it is off, and the demonstration shipment.`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="User ID" value={user} onChange={(event) => setUser(event.target.value)} />
        <Input label="Reason" value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
        <div className="flex gap-2 sm:col-span-2"><Button type="button" variant="secondary" disabled={!ready} onClick={() => void send(true)}>Add tester</Button><Button type="button" variant="ghost" disabled={!ready} onClick={() => void send(false)}>Remove tester</Button></div>
        {notice ? <Notice className="sm:col-span-2">{notice}</Notice> : null}
      </div>
    </Panel>
  );
}

const ratesSchema = z.array(z.object({ rate_kobo_per_usd: z.number(), source: z.string(), at: z.string() }));
/** Super admin sets it; finance reads it. */
export function ClubRate({ edits, onSaved }: { edits: boolean; onSaved: () => Promise<void> }) {
  const [rates, setRates] = useState<z.infer<typeof ratesSchema>>([]);
  const [form, setForm] = useState({ rate: '', source: '', reason: '' });
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async () => setRates(ratesSchema.safeParse((await clubAdminCall('admin_club_rates')).data).data ?? []), []);
  useEffect(() => {
    void load();
  }, [load]);
  const save = async () => {
    if (!window.confirm(`Set ₦${form.rate} to the dollar? Every shipment that is not yet open for payment is priced again and its members are told.`)) return;
    const res = await clubAdminCall('admin_set_club_rate', { p_rate: nairaToKobo(form.rate), p_source: form.source, p_reason: form.reason });
    setNotice(res.error ? clubError(res.error) : 'Saved.');
    if (res.error) return;
    setForm({ rate: '', source: '', reason: '' });
    await Promise.all([load(), onSaved()]);
  };
  return (
    <Panel title="Exchange rate" description="A new rate changes the price of unpaid shipments only.">
      <div className="space-y-4">
        {edits ? (
          <form className="grid gap-3 sm:grid-cols-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <Input label="Naira for one dollar" inputMode="numeric" value={form.rate} onChange={(event) => setForm({ ...form, rate: event.target.value })} />
            <Input label="Where it is from" value={form.source} maxLength={120} onChange={(event) => setForm({ ...form, source: event.target.value })} />
            <Input label="Reason" value={form.reason} maxLength={200} onChange={(event) => setForm({ ...form, reason: event.target.value })} />
            <div className="sm:col-span-3"><Button type="submit" disabled={!nairaToKobo(form.rate) || form.source.trim().length < 3 || form.reason.trim().length < 5}>Set rate</Button></div>
          </form>
        ) : null}
        {notice ? <Notice>{notice}</Notice> : null}
        {rates.length ? <ul className="divide-y divide-border text-sm">{rates.map((r) => <li key={r.at} className="flex flex-wrap justify-between gap-2 py-2"><span className="font-semibold">{formatNairaFromKobo(r.rate_kobo_per_usd)} to the dollar</span><span className="text-muted-foreground">{r.source}, {r.at.slice(0, 10)}</span></li>)}</ul> : <p className="text-sm text-muted-foreground">No rate recorded.</p>}
      </div>
    </Panel>
  );
}

const metricsSchema = z.array(z.object({
  batch_id: z.string(), name: z.string(), interested: z.number(), payers: z.number(), paid_units: z.number(), target_units: z.number(), hours_to_lock: z.coerce.number().nullable(), refunds: z.number(), claims: z.number(), days_late: z.number().nullable(), margin_minor: z.number().nullable(),
}));
export function ClubFigures() {
  const [rows, setRows] = useState<z.infer<typeof metricsSchema> | null>(null);
  useEffect(() => {
    void clubAdminCall('admin_club_metrics').then((res) => setRows(metricsSchema.safeParse(res.data).data ?? []));
  }, []);
  if (!rows?.length) return null;
  return (
    <Panel title="Pilot figures">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead><tr className="text-xs text-muted-foreground">{['Shipment', 'Interested', 'Paid', 'Units', 'Hours to fill', 'Refunds', 'Problems', 'Days late', ...(rows[0]?.margin_minor === null ? [] : ['Left over'])].map((h) => <th key={h} scope="col" className="py-2 pr-4 font-semibold">{h}</th>)}</tr></thead>
          <tbody>{rows.map((m) => <tr key={m.batch_id} className="border-t border-border tabular-nums">{[m.name, m.interested, m.payers, `${m.paid_units} of ${m.target_units}`, m.hours_to_lock ?? '', m.refunds, m.claims, m.days_late ?? '', ...(m.margin_minor === null ? [] : [formatNairaFromKobo(m.margin_minor)])].map((v, i) => <td key={i} className="py-2 pr-4">{v}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </Panel>
  );
}
