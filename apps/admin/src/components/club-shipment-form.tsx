'use client';

import { useState, type FormEvent } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import { STEP_NAMES, clubError, dollarsToCents, nairaToKobo, type ClubBatch, type ClubBatches } from '../lib/club';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { clubAdminCall } from './club-admin-shared';
import { FormSection, LongText, RowsEditor, SaveBar, Tick, mayLeave, useUnsaved } from './club-form';
import { Panel } from './admin-ui';

const usd = (cents: number | undefined) => (cents === undefined ? '' : (cents / 100).toFixed(2));
const naira = (minor: number | undefined) => (minor === undefined ? '' : String(Math.round(minor / 100)));
/** A time in the box is Lagos time, whatever the computer is set to. */
const lagosBox = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 3_600_000).toISOString().slice(0, 16) : '');

const start = (b: ClubBatch | null) => ({
  product: b?.product_id ?? '', target: b ? String(b.target_units) : '', gate: String(b?.gate_multiple ?? 2.5), closes: lagosBox(b?.interest_closes_at ?? null), window: String(b?.window_hours ?? 72), priority: String(b?.priority_hours ?? 12),
  confirmed: b?.supplier_confirmed ?? false, count: b?.show_interest_count ?? false, from: b?.delivery_from ?? '', to: b?.delivery_to ?? '',
  goods: usd(b?.cost?.product_usd_cents), shipping: usd(b?.cost?.shipping_usd_cents), duty: usd(b?.cost?.duty_usd_cents), handling: usd(b?.cost?.handling_usd_cents), local: naira(b?.cost?.local_minor), fee: naira(b?.cost?.fee_minor),
  rate: naira(b?.rate_kobo_per_usd), source: b?.rate_source ?? '', buffer: String(b?.fx_buffer_pct ?? 5),
  hub: b?.details.hub_address ?? '', hours: b?.details.pickup_hours ?? '', unfilled: b?.details.if_not_filled ?? '', damaged: b?.details.if_damaged ?? '', faq: b?.details.faq ?? [], expected: b?.details.expected ?? {},
});
export type ShipmentForm = ReturnType<typeof start>;
const MONEY = ['goods', 'shipping', 'duty', 'handling', 'local', 'fee', 'rate', 'source', 'buffer'] as const;
const whole = (text: string) => (/^\d{1,6}$/.test(text.trim()) ? Number(text) : 0);

export function shipmentErrors(f: ShipmentForm, money: boolean): string[] {
  return [
    !f.product ? 'Choose a product.' : '',
    !whole(f.target) ? 'Target: a whole number of 1 or more.' : '',
    !(Number(f.gate) >= 1) ? 'Interest needed: 1 or more times the target.' : '',
    !whole(f.window) ? 'Payment window: whole hours, 1 or more.' : '',
    !/^\d{1,3}$/.test(f.priority.trim()) || Number(f.priority) > whole(f.window) ? 'First hours for interested members: no more than the window.' : '',
    f.from && f.to && f.from > f.to ? 'Arrival: the first date is after the last.' : '',
    f.faq.some((q) => !q.q.trim() || !q.a.trim()) ? 'Questions: fill both boxes or remove the row.' : '',
    money && [f.goods, f.shipping, f.duty, f.handling].some((x) => dollarsToCents(x) === null) ? 'Costs in dollars: use a figure like 12.50, or 0.' : '',
    money && [f.local, f.fee].some((x) => nairaToKobo(x) === null) ? 'Local costs and fee: whole naira, or 0.' : '',
    money && !nairaToKobo(f.rate) ? 'Exchange rate: whole naira for one dollar.' : '',
    money && f.source.trim().length < 3 ? 'Write where the rate is from.' : '',
    money && !(Number(f.buffer) >= 0 && Number(f.buffer) <= 25 && f.buffer.trim() !== '') ? 'Rate allowance: 0 to 25 percent.' : '',
  ].filter(Boolean);
}

/** One shipment. Operations change its words, dates and target; the cost sheet and the rate are a super admin's. */
export function ShipmentEditor({ batch, products, onClose, onSaved }: { batch: ClubBatch | null; products: ClubBatches['products']; onClose: () => void; onSaved: (id: string) => Promise<void> }) {
  const { role } = useAdminStore();
  const boss = can(role, 'admin_save_club_price_claim');
  const [base, setBase] = useState(() => start(batch));
  const [form, setForm] = useState(base);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(base);
  const early = !batch || ['DRAFT', 'INTEREST', 'GATE_READY'].includes(batch.state);
  const priced = boss && early;
  const moneyChanged = !batch || MONEY.some((k) => form[k] !== base[k]);
  useUnsaved(dirty);
  const box = (key: Exclude<keyof ShipmentForm, 'confirmed' | 'count' | 'faq' | 'expected'>) => ({ value: form[key], onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }) });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const sendMoney = priced && moneyChanged;
    const wrong = shipmentErrors(form, sendMoney);
    setErrors(wrong);
    if (wrong.length) return;
    if (batch && sendMoney && batch.state !== 'DRAFT' && !window.confirm('This changes the price. Members who showed interest are told. Continue?')) return;
    setBusy(true);
    const res = await clubAdminCall('admin_save_club_batch', { p_id: batch?.id ?? null, p_data: {
      ...(batch ? {} : { product_id: form.product }),
      ...(early ? { target_units: whole(form.target), gate_multiple: Number(form.gate), interest_closes_at: form.closes ? `${form.closes}:00+01:00` : null, window_hours: whole(form.window), priority_hours: Number(form.priority), supplier_confirmed: form.confirmed } : {}),
      show_interest_count: form.count, delivery_from: form.from || null, delivery_to: form.to || null,
      // Anything else the shipment already says about itself is sent back unchanged.
      details: { ...batch?.details, hub_address: form.hub, pickup_hours: form.hours, if_not_filled: form.unfilled, if_damaged: form.damaged, faq: form.faq, expected: form.expected },
      ...(sendMoney ? {
        cost: { product_usd_cents: dollarsToCents(form.goods), shipping_usd_cents: dollarsToCents(form.shipping), duty_usd_cents: dollarsToCents(form.duty), handling_usd_cents: dollarsToCents(form.handling), local_minor: nairaToKobo(form.local), fee_minor: nairaToKobo(form.fee) },
        rate_kobo_per_usd: nairaToKobo(form.rate), rate_source: form.source, fx_buffer_pct: Number(form.buffer),
      } : {}),
    } });
    setBusy(false);
    if (res.error) return setErrors([clubError(res.error)]);
    setBase(form);
    await onSaved(res.data as string);
  };

  return (
    <Panel title={batch ? 'Edit this shipment' : 'New shipment'} description={batch ? undefined : 'It stays a draft until you publish it.'} actions={<Button type="button" variant="ghost" onClick={() => mayLeave(dirty) && onClose()}>Close</Button>}>
      <form className="space-y-6" noValidate onSubmit={(event) => void save(event)}>
        <FormSection title="Product and target" hint={early ? undefined : 'These are fixed once payment has opened.'}>
          <Select label="Product" value={form.product} disabled={Boolean(batch)} onChange={(event) => setForm({ ...form, product: event.target.value })} options={[{ value: '', label: 'Choose a product' }, ...products.filter((p) => p.side === 'import').map((p) => ({ value: p.id, label: p.name }))]} />
          <Input label="Target units" type="number" min={1} disabled={!early} {...box('target')} />
          <Input label="Interest needed, as times the target" type="number" step="0.1" min={1} hint="2.5 means 250 units wanted for a target of 100" disabled={!early} {...box('gate')} />
          <Input label="Interest closes (Lagos time)" type="datetime-local" disabled={!early} {...box('closes')} />
          <Input label="Payment window, hours" type="number" min={1} disabled={!early} {...box('window')} />
          <Input label="First hours for interested members" type="number" min={0} disabled={!early} {...box('priority')} />
          <fieldset disabled={!early}><Tick label="Supplier confirmed" checked={form.confirmed} onChange={(confirmed) => setForm({ ...form, confirmed })} /></fieldset>
          <Tick label="Show members how many are interested" checked={form.count} onChange={(count) => setForm({ ...form, count })} />
        </FormSection>
        {priced ? (
          <FormSection title="Cost of one unit and exchange rate" hint="Only super admins see or change this. Members see the parts of the price, never the fee on its own.">
            <Input label="Goods, dollars" inputMode="decimal" {...box('goods')} />
            <Input label="Shipping, dollars" inputMode="decimal" {...box('shipping')} />
            <Input label="Duties, dollars" inputMode="decimal" {...box('duty')} />
            <Input label="Handling, dollars" inputMode="decimal" {...box('handling')} />
            <Input label="Local costs, naira" inputMode="numeric" {...box('local')} />
            <Input label="AskAlert fee, naira" inputMode="numeric" {...box('fee')} />
            <Input label="Naira for one dollar" inputMode="numeric" {...box('rate')} />
            <Input label="Where the rate is from" maxLength={120} {...box('source')} />
            <Input label="Allowance on the rate, percent" type="number" min={0} max={25} step="0.5" {...box('buffer')} />
          </FormSection>
        ) : null}
        <FormSection title="Arrival dates" hint="Members see these as estimates.">
          <Input label="Expected from" type="date" {...box('from')} />
          <Input label="Expected to" type="date" {...box('to')} />
          {Object.entries(STEP_NAMES).map(([step, name]) => <Input key={step} label={name} type="date" value={form.expected[step] ?? ''} onChange={(event) => setForm({ ...form, expected: { ...form.expected, [step]: event.target.value } })} />)}
        </FormSection>
        <FormSection title="Different from the product page" hint="Leave a box empty to use what the product says.">
          <LongText label="Hub address" value={form.hub} max={300} rows={2} onChange={(hub) => setForm({ ...form, hub })} />
          <Input label="Pickup hours" maxLength={200} {...box('hours')} />
          <LongText label="If the shipment does not fill" value={form.unfilled} max={1000} rows={3} onChange={(unfilled) => setForm({ ...form, unfilled })} />
          <LongText label="If goods arrive damaged" value={form.damaged} max={1000} rows={3} onChange={(damaged) => setForm({ ...form, damaged })} />
          <RowsEditor label="Questions" rows={form.faq} max={15} blank={{ q: '', a: '' }} boxes={[{ key: 'q', label: 'Question' }, { key: 'a', label: 'Answer', wide: true }]} onChange={(faq) => setForm({ ...form, faq })} />
        </FormSection>
        <SaveBar dirty={dirty} busy={busy} errors={errors} label="Save shipment">{dirty ? <Button type="button" variant="ghost" onClick={() => { setForm(base); setErrors([]); }}>Undo changes</Button> : null}</SaveBar>
      </form>
    </Panel>
  );
}
