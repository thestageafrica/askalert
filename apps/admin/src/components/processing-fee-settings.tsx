'use client';

import { Gate } from './gate';
import { useState } from 'react';
import { z } from 'zod';
import { Button, Input } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';

const settingsSchema = z.object({
  proc_fee_local_bps: z.number(),
  proc_fee_intl_bps: z.number(),
  proc_fee_vat_bps: z.number(),
  proc_fee_purposes: z.record(z.boolean()),
  proc_methods_local: z.array(z.string()),
  proc_methods_intl: z.array(z.string()),
  bank_transfer_max_minor: z.number(),
  proc_excess_handling: z.enum(['refund', 'credit']),
  shortfall_wait_hours: z.number(),
  shortfall_tolerance_minor: z.number(),
  payout_requires_settlement: z.boolean(),
  proc_fee_is_vatable: z.boolean(),
  proc_fee_refund_policy: z.record(z.string()),
  min_commission_minor: z.number(),
  round_total_to_naira: z.boolean(),
  proc_fee_fixed_minor: z.number(),
});
type Settings = z.infer<typeof settingsSchema>;

const line = z.object({ fee_minor: z.number(), fee_vat_minor: z.number(), total_minor: z.number(), methods: z.array(z.string()), transfer_unavailable: z.boolean() });
const previewSchema = z.object({
  amount_minor: z.number(),
  vat_on_top_minor: z.number(),
  price_minor: z.number(),
  commission_minor: z.number(),
  vendor_amount_minor: z.number(),
  local: line,
  international: line,
});

const PURPOSES: [string, string][] = [
  ['service_payment', 'Service payment'],
  ['inspection_fee', 'Inspection fee'],
  ['inspection_balance', 'Balance after inspection'],
  ['job_balance', 'Job balance'],
  ['change_order', 'Extra work'],
  ['booking', 'Booking'],
  ['booking_fee', 'Booking fee'],
  ['milestone', 'Milestone'],
  ['staged_fee', 'Staged payment fee'],
  ['buyer_starter', 'Buyer plan'],
  ['vendor_pro', 'Vendor plan'],
  ['credit_topup', 'Credit pack'],
  ['plan', 'Other plan'],
];
const REASONS: [string, string][] = [
  ['buyer_cancels', 'Buyer cancels'],
  ['vendor_fails', 'Vendor fails'],
  ['askalert_error', 'AskAlert error'],
  ['dispute', 'Dispute'],
];
const METHODS = ['card', 'banktransfer', 'ussd', 'account', 'applepay', 'googlepay'];
const PRICES: [string, string][] = [
  ['credit_pack_minor', 'Credit pack price (₦)'],
];

/** Basis points and kobo are typed as percent and naira. */
const NUMBERS: [keyof Settings, string][] = [
  ['proc_fee_local_bps', 'Local rate %'],
  ['proc_fee_intl_bps', 'International rate %'],
  ['proc_fee_vat_bps', 'VAT on provider fees %'],
  ['bank_transfer_max_minor', 'Bank transfer limit (₦, owner to confirm with Flutterwave)'],
  ['shortfall_tolerance_minor', 'Rounding tolerance (₦)'],
  ['min_commission_minor', 'Smallest commission per payment (₦)'],
  ['shortfall_wait_hours', 'Shortfall wait (hours)'],
  ['proc_fee_fixed_minor', 'Fixed fee per payment (₦, inside the processing fee; up to 1,000)'],
];

function fmt(minor: number): string {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(minor / 100);
}

/** Percent to basis points and naira to kobo are both times 100; hours are whole. */
function toStored(key: keyof Settings, text: string): number | null {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  if (key === 'shortfall_wait_hours') return m[2] ? null : Number(m[1]);
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

const SELECT = 'w-full rounded-md border border-input bg-background px-2 py-2 text-xs';

export function ProcessingFeeSettings({ locked }: { locked: boolean }) {
  const [current, setCurrent] = useState<Settings | null>(null);
  const [patch, setPatch] = useState<Partial<Settings>>({});
  const [reason, setReason] = useState('');
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [priceText, setPriceText] = useState<Record<string, string>>({});
  const [amount, setAmount] = useState('15000');
  const [purpose, setPurpose] = useState('service_payment');
  const [preview, setPreview] = useState<z.infer<typeof previewSchema> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const { data } = await sb.from('rate_settings').select('*').lte('effective_from', new Date().toISOString())
      .order('effective_from', { ascending: false }).limit(1).maybeSingle();
    const parsed = settingsSchema.safeParse(data);
    if (!parsed.success) { setNotice('The processing fee settings are not available yet. Apply the database update first.'); return; }
    setCurrent(parsed.data);
    const p = await adminRpc(sb, 'admin_get_payment_prices');
    const priced = z.record(z.number()).safeParse(p.data);
    if (priced.success) setPrices(priced.data);
  }

  async function call(fn: string, args: Record<string, unknown>) {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return false; }
    setNotice(null);
    const { error } = await adminRpc(sb, fn, args);
    if (error) {
      setNotice(error.message.includes('permission_denied') ? 'Only a super admin can change this.' : `Not saved: ${error.message}`);
      return false;
    }
    setNotice('Saved. It applies to new invoices only.');
    return true;
  }

  async function save() {
    if (await call('admin_update_rate_settings', { p_patch: patch, p_note: reason.trim() })) {
      setPatch({});
      await load();
    }
  }

  async function savePrice(key: string) {
    const value = toStored('min_commission_minor', priceText[key] ?? '');
    if (value === null) { setNotice('Enter the price in naira.'); return; }
    if (await call('admin_set_payment_price', { p_key: key, p_value_minor: value, p_reason: reason.trim() })) await load();
  }

  async function runPreview() {
    const sb = adminBrowserClient();
    const minor = toStored('min_commission_minor', amount);
    if (!sb || minor === null) { setNotice('Enter an amount in naira.'); return; }
    const { data } = await adminRpc(sb, 'admin_preview_payment', { p_amount_minor: minor, p_purpose: purpose });
    const parsed = previewSchema.safeParse(data);
    setPreview(parsed.success ? parsed.data : null);
    setNotice(parsed.success ? null : 'Could not work out the preview.');
  }

  const title = <h2 className="text-sm font-extrabold text-foreground">Processing fee and prices</h2>;
  if (!current) {
    return (
      <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
        {title}
        <Button size="md" variant="secondary" onClick={() => void load()}>Load processing fee settings</Button>
        {notice && <p className="text-xs text-muted-foreground">{notice}</p>}
      </section>
    );
  }

  const v: Settings = { ...current, ...patch };
  const change = <K extends keyof Settings>(key: K, value: Settings[K]) => setPatch((p) => ({ ...p, [key]: value }));
  const ready = !locked && reason.trim().length >= 3;

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      {title}
      <p className="text-xs text-muted-foreground">
        The buyer pays this on top of the price. Each change needs a reason, is audited and applies to new invoices only.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        {NUMBERS.map(([key, label]) => (
          <Input
            key={key}
            label={label}
            inputMode="decimal"
            disabled={locked}
            defaultValue={key === 'shortfall_wait_hours' ? String(current[key]) : String(Number(current[key]) / 100)}
            onChange={(e) => {
              const stored = toStored(key, e.target.value);
              if (stored !== null) setPatch((p) => ({ ...p, [key]: stored }));
            }}
          />
        ))}
        <label className="text-xs font-semibold">
          When more was collected than needed
          <select className={SELECT} disabled={locked} value={v.proc_excess_handling}
            onChange={(e) => change('proc_excess_handling', e.target.value === 'credit' ? 'credit' : 'refund')}>
            <option value="refund">Queue a refund</option>
            <option value="credit">Record as credit</option>
          </select>
        </label>
      </div>

      <div className="space-y-1 text-xs">
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" disabled={locked} checked={v.round_total_to_naira} onChange={(e) => change('round_total_to_naira', e.target.checked)} />
          Round the buyer&apos;s total up to the next whole naira (the extra kobo are part of the processing fee)
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" disabled={locked} checked={v.payout_requires_settlement} onChange={(e) => change('payout_requires_settlement', e.target.checked)} />
          Pay vendors only after the payment has settled
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" disabled={locked} checked={v.proc_fee_is_vatable} onChange={(e) => change('proc_fee_is_vatable', e.target.checked)} />
          The processing fee is subject to VAT (your accountant must confirm before you turn this on)
        </label>
      </div>

      <fieldset className="text-xs">
        <legend className="font-semibold">Charge the fee on</legend>
        <div className="grid sm:grid-cols-2">
          {PURPOSES.map(([key, label]) => (
            <label key={key} className="flex min-h-11 items-center gap-2">
              <input type="checkbox" disabled={locked} checked={v.proc_fee_purposes[key] ?? true}
                onChange={(e) => change('proc_fee_purposes', { ...v.proc_fee_purposes, [key]: e.target.checked })} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      {([['proc_methods_local', 'Local payment methods'], ['proc_methods_intl', 'International methods']] as const).map(([key, label]) => (
        <fieldset key={key} className="text-xs">
          <legend className="font-semibold">{label}</legend>
          <div className="flex flex-wrap gap-4">
            {METHODS.map((m) => (
              <label key={m} className="flex min-h-11 items-center gap-2">
                <input type="checkbox" disabled={locked} checked={v[key].includes(m)}
                  onChange={(e) => change(key, e.target.checked ? [...v[key], m] : v[key].filter((x) => x !== m))} />
                {m}
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      <fieldset className="grid gap-3 text-xs sm:grid-cols-2">
        <legend className="font-semibold">Is the processing fee refunded?</legend>
        <p className="text-muted-foreground sm:col-span-2">Used only for payments made while &quot;Refund includes the processing fee&quot; is not ticked. The payment provider does not return its fee.</p>
        {REASONS.map(([key, label]) => (
          <label key={key}>
            {label}
            <select className={SELECT} disabled={locked} value={v.proc_fee_refund_policy[key] === 'always' ? 'always' : 'never'}
              onChange={(e) => change('proc_fee_refund_policy', { ...v.proc_fee_refund_policy, [key]: e.target.value })}>
              <option value="never">Never</option>
              <option value="always">Always</option>
            </select>
          </label>
        ))}
      </fieldset>

      {!locked && (
        <>
          <Input label="Reason for change" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Gate rpc="admin_update_rate_settings"><Button size="md" disabled={!ready || Object.keys(patch).length === 0} onClick={() => void save()}>Save processing fee settings</Button></Gate>
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">Plan prices are set in Pricing and plans.</p>
            {PRICES.map(([key, label]) => (
              <div key={key} className="flex items-end gap-2">
                <Input label={label} inputMode="decimal" placeholder={prices[key] == null ? 'Not set' : String(prices[key] / 100)}
                  value={priceText[key] ?? ''} onChange={(e) => setPriceText((t) => ({ ...t, [key]: e.target.value }))} />
                <Gate rpc="admin_set_payment_price"><Button size="md" variant="secondary" disabled={!ready || !priceText[key]} onClick={() => void savePrice(key)}>Save price</Button></Gate>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="space-y-2 rounded-lg border border-border/60 p-3">
        <h3 className="text-xs font-semibold">Preview what a buyer pays (saved settings)</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          <Input label="Amount (₦)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <label className="text-xs">
            Purpose
            <select className={SELECT} value={purpose} onChange={(e) => setPurpose(e.target.value)}>
              {PURPOSES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
        </div>
        <Button size="md" variant="secondary" onClick={() => void runPreview()}>Preview</Button>
        {preview && (
          <dl className="grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1 text-xs tabular-nums">
            <dt /><dd className="font-semibold">Local</dd><dd className="font-semibold">International</dd>
            <dt>Amount</dt><dd>{fmt(preview.amount_minor)}</dd><dd>{fmt(preview.amount_minor)}</dd>
            <dt>VAT on AskAlert&apos;s fee added</dt><dd>{fmt(preview.vat_on_top_minor)}</dd><dd>{fmt(preview.vat_on_top_minor)}</dd>
            <dt>Payment processing fee</dt><dd>{fmt(preview.local.fee_minor)}</dd><dd>{fmt(preview.international.fee_minor)}</dd>
            <dt>of which VAT on the line</dt><dd>{fmt(preview.local.fee_vat_minor)}</dd><dd>{fmt(preview.international.fee_vat_minor)}</dd>
            <dt className="font-bold">Buyer pays</dt><dd className="font-bold">{fmt(preview.local.total_minor)}</dd><dd className="font-bold">{fmt(preview.international.total_minor)}</dd>
            <dt>AskAlert commission</dt><dd>{fmt(preview.commission_minor)}</dd><dd>{fmt(preview.commission_minor)}</dd>
            <dt>Vendor receives</dt><dd>{fmt(preview.vendor_amount_minor)}</dd><dd>{fmt(preview.vendor_amount_minor)}</dd>
            <dt>Methods</dt><dd>{preview.local.methods.join(', ')}</dd><dd>{preview.international.methods.join(', ')}</dd>
          </dl>
        )}
      </div>

      {notice && <p className="text-xs text-muted-foreground">{notice}</p>}
    </section>
  );
}
