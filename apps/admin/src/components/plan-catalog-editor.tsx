'use client';

import { countOf } from '@askalert/core';
import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { formatNairaFromKobo } from '../lib/format-naira';
import { PLAN_SETTINGS, emptyPlanForm, limitFields, planDetails, planFigures, planForm, type CatalogPlan, type PlanCatalog, type PlanForm } from '../lib/plan-catalog';
import { Panel, StatusBadge } from './admin-ui';
import { Gate } from './gate';

type Change = (fn: string, args: Record<string, unknown>) => void;
type Shared = { editable: boolean; ready: boolean; change: Change };

function Tick({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
      <input type="checkbox" className="size-5 accent-orange-500" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function PlanFields({ form, set, disabled, free }: { form: PlanForm; set: (part: Partial<PlanForm>) => void; disabled: boolean; free: boolean }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Name" value={form.name} maxLength={40} disabled={disabled} onChange={(e) => set({ name: e.target.value })} />
        <Input label="Badge" hint="Example: Most popular. Leave empty for none." value={form.badge} maxLength={24} disabled={disabled} onChange={(e) => set({ badge: e.target.value })} />
        <Input label="Place on the ladder" hint="A bigger number is a higher plan. Free is 0." inputMode="numeric" value={form.rank} disabled={disabled || free} onChange={(e) => set({ rank: e.target.value })} />
        <Input label="Order on the page" inputMode="numeric" value={form.sort} disabled={disabled} onChange={(e) => set({ sort: e.target.value })} />
      </div>
      <Input label="Short description" value={form.description} maxLength={160} disabled={disabled} onChange={(e) => set({ description: e.target.value })} />
      <label className="block text-sm font-semibold">
        What it includes, one line each
        <textarea className="mt-1 min-h-32 w-full rounded-xl border border-border bg-card p-3 text-sm font-normal" value={form.bullets} disabled={disabled} onChange={(e) => set({ bullets: e.target.value })} />
        <span className="text-xs font-normal text-muted-foreground">Up to 12 lines of 100 characters.</span>
      </label>
      {free ? null : <Tick label="Offered to customers" checked={form.active} disabled={disabled} onChange={(active) => set({ active })} />}
    </div>
  );
}

function Figures({ form, set, disabled, free }: { form: PlanForm; set: (part: Partial<PlanForm>) => void; disabled: boolean; free: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Input label="Price for one month (₦)" hint="Before VAT." inputMode="numeric" value={form.price} disabled={disabled || free} onChange={(e) => set({ price: e.target.value })} />
      {limitFields(form.mode).map(({ key, label, type }) => {
        const value = form.limits[key];
        const put = (next: string | boolean) => set({ limits: { ...form.limits, [key]: next } });
        return type === 'switch'
          ? <Tick key={key} label={label} checked={value === true} disabled={disabled} onChange={put} />
          : <Input key={key} label={label} hint={value === '' ? 'Not set.' : undefined} inputMode="numeric" value={typeof value === 'string' ? value : ''} disabled={disabled} onChange={(e) => put(e.target.value)} />;
      })}
    </div>
  );
}

function PlanCard({ plan, editable, ready, change }: { plan: CatalogPlan } & Shared) {
  const [form, setForm] = useState(() => planForm(plan));
  const set = (part: Partial<PlanForm>) => setForm((now) => ({ ...now, ...part }));
  const free = plan.ladder_rank === 0;
  const details = planDetails(form);
  const figures = planFigures(form);
  return (
    <details className="rounded-xl border border-border p-3">
      <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 text-sm font-bold">
        <span className="capitalize">{plan.mode}</span> {plan.name}
        <span className="font-normal text-muted-foreground">{plan.price_minor === 0 ? 'free' : `${formatNairaFromKobo(plan.price_minor)} a month`}</span>
        {plan.badge ? <StatusBadge tone="accent">{plan.badge}</StatusBadge> : null}
        {plan.active ? null : <StatusBadge tone="warning">Not offered</StatusBadge>}
      </summary>
      <div className="space-y-5 pt-3">
        <PlanFields form={form} set={set} disabled={!editable} free={free} />
        {editable ? <Gate rpc="admin_save_plan"><Button type="button" variant="secondary" className="min-h-11" disabled={!ready || !details}
          onClick={() => change('admin_save_plan', { p_plan_id: plan.id, p_data: details })}>Save wording and order</Button></Gate> : null}
        <Figures form={form} set={set} disabled={!editable} free={free} />
        {editable ? <Gate rpc="admin_publish_plan"><Button type="button" variant="secondary" className="min-h-11" disabled={!ready || !figures}
          onClick={() => figures && change('admin_publish_plan', { p_plan_id: plan.id, p_base_version: plan.version, p_price_minor: figures.price_minor, p_limits: figures.limits })}>
          Save price and allowances
        </Button></Gate> : null}
      </div>
    </details>
  );
}

function NewPlan({ ready, change }: Shared) {
  const [form, setForm] = useState(() => emptyPlanForm('buyer'));
  const set = (part: Partial<PlanForm>) => setForm((now) => ({ ...now, ...part }));
  const details = planDetails(form);
  const figures = planFigures(form);
  return (
    <Gate rpc="admin_save_plan">
      <details className="rounded-xl border border-dashed border-border p-3">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">Add a plan</summary>
        <div className="space-y-5 pt-3">
          <label className="block text-sm font-semibold">
            For
            <select className="mt-1 block min-h-11 rounded-xl border border-border bg-card px-3 font-normal" value={form.mode} onChange={(e) => setForm(emptyPlanForm(e.target.value === 'vendor' ? 'vendor' : 'buyer'))}>
              <option value="buyer">Buyers</option>
              <option value="vendor">Vendors</option>
            </select>
          </label>
          <PlanFields form={form} set={set} disabled={false} free={false} />
          <Figures form={form} set={set} disabled={false} free={false} />
          <Button type="button" className="min-h-11" disabled={!ready || !details || !figures}
            onClick={() => change('admin_save_plan', { p_plan_id: null, p_data: { ...details, ...figures } })}>Add this plan</Button>
        </div>
      </details>
    </Gate>
  );
}

function NumberRow({ name, help, saved, min, max, unit, editable, ready, onSave }: {
  name: string; help?: string; saved: number; min: number; max: number; unit: string; editable: boolean; ready: boolean; onSave: (value: number) => void;
}) {
  const [text, setText] = useState(String(saved));
  const value = /^\d{1,4}$/.test(text.trim()) ? Number(text) : null;
  return (
    <li className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border p-3">
      <span className="min-w-0 text-sm font-semibold">{name}: {saved}{unit}{help ? <span className="block text-xs font-normal text-muted-foreground">{help}</span> : null}</span>
      {editable ? (
        <span className="flex items-end gap-2">
          <Input label={`New value, ${min} to ${max}`} inputMode="numeric" className="w-28" value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="button" variant="secondary" className="min-h-11" disabled={!ready || value === null || value === saved || value < min || value > max}
            onClick={() => value !== null && onSave(value)}>Save</Button>
        </span>
      ) : null}
    </li>
  );
}

export function PlanCatalogEditor({ catalog, ...shared }: { catalog: PlanCatalog } & Shared) {
  const { change } = shared;
  return (
    <>
      <Panel title="Plans" description="What customers see on their Plans and credits page. A change applies to new purchases only; people keep what they bought until it ends.">
        <div className="space-y-2">
          {catalog.plans.map((plan) => <PlanCard key={`${plan.id}:${JSON.stringify(plan)}`} plan={plan} {...shared} />)}
          {shared.editable ? <NewPlan key={catalog.plans.length} {...shared} /> : null}
        </div>
      </Panel>
      <Panel title="Discount for paying longer" description="Taken off the price before VAT. One month has no discount.">
        <ul className="space-y-2">
          {catalog.discounts.filter((d) => d.months > 1).map((d) => (
            <NumberRow key={`${d.months}:${d.pct}`} name={countOf(d.months, 'month')} saved={d.pct} unit="%" min={0} max={50} {...shared}
              onSave={(pct) => change('admin_save_term_discount', { p_months: d.months, p_pct: pct })} />
          ))}
        </ul>
      </Panel>
      <Panel title="Plan rules">
        <ul className="space-y-2">
          {catalog.settings.map((s) => (
            <NumberRow key={`${s.key}:${s.value}`} name={PLAN_SETTINGS[s.key]?.name ?? s.key} help={PLAN_SETTINGS[s.key]?.help} saved={s.value} unit="" min={s.min} max={s.max} {...shared}
              onSave={(value) => change('admin_save_plan_setting', { p_key: s.key, p_value: value })} />
          ))}
        </ul>
      </Panel>
    </>
  );
}
