'use client';

import { Gate } from './gate';
import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';

interface RateSettings {
  id: string;
  effective_from: string;
  commission_pct: number;
  insp_fee_platform_share_pct: number;
  insp_fee_platform_min_minor: number;
  vat_enabled: boolean;
  vat_pct: number;
  prices_include_vat: boolean;
  buyer_pays_booking_vat: boolean;
  processor_fee_bearer: string;
  payout_fee_bearer: string;
  staged_fee_pct: number;
  staged_fee_min_minor: number | null;
  staged_fee_max_minor: number | null;
  vat_on_credits_timing: string;
  note: string;
}

function formatKobo(minor: number | null): string {
  if (minor === null) return '';
  return String(minor / 100);
}
function parseKobo(value: string): number | null {
  if (!value.trim()) return null;
  const n = Math.round(parseFloat(value) * 100);
  return isNaN(n) ? null : n;
}

export function RatesFeesPanel({ locked }: { locked: boolean }) {
  const [settings, setSettings] = useState<Partial<RateSettings>>({});
  const [current, setCurrent] = useState<RateSettings | null>(null);
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  async function load() {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Supabase not configured.'); return; }
    const { data, error } = await sb
      .from('rate_settings')
      .select('*')
      .lte('effective_from', new Date().toISOString())
      .order('effective_from', { ascending: false })
      .limit(1)
      .maybeSingle<RateSettings>();
    if (error || !data) {
      setNotice('Failed to load rate settings.');
      return;
    }
    setCurrent(data);
    setLoaded(true);
  }

  async function save() {
    if (!note.trim()) {
      setNotice('A reason note is required before saving rate changes.');
      return;
    }
    setBusy(true);
    setNotice(null);
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Supabase not configured.'); setBusy(false); return; }
    const patch: Record<string, unknown> = { ...settings, note };
    const { error } = await adminRpc(sb, 'admin_update_rate_settings', { p_patch: patch });
    setBusy(false);
    if (error) {
      setNotice('Save failed: ' + error.message);
    } else {
      setNotice('Rate settings saved. New row is now effective.');
      setSettings({});
      setNote('');
      void load();
    }
  }

  if (!loaded) {
    return (
      <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-extrabold text-foreground">Rates &amp; fees</h2>
        <Button size="md" variant="secondary" onClick={() => void load()}>
          Load current settings
        </Button>
      </section>
    );
  }

  const c = current!;
  const hasUnsetClamps = c.staged_fee_min_minor === null || c.staged_fee_max_minor === null;

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold text-foreground">Rates &amp; fees</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Effective from {new Date(c.effective_from).toLocaleString('en-NG')}. Changes
          create a new versioned row and audit the change.
        </p>
      </div>

      {hasUnsetClamps && (
        <div className="rounded-lg bg-warning/10 border border-warning/30 px-3 py-2 text-xs text-warning-foreground">
          ⚠ Staged fee min and/or max are unset — no clamp is enforced. Set them before enabling staged payments.
        </div>
      )}

      {/* Commission & VAT */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold mb-1">Commission %</label>
          <Input
            type="number"
            defaultValue={c.commission_pct}
            disabled={locked}
            min={0} max={100} step={0.1}
            onChange={(e) => setSettings((s) => ({ ...s, commission_pct: parseFloat(e.target.value) }))}
          />
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">VAT %</label>
          <Input
            type="number"
            defaultValue={c.vat_pct}
            disabled={locked}
            min={0} max={100} step={0.5}
            onChange={(e) => setSettings((s) => ({ ...s, vat_pct: parseFloat(e.target.value) }))}
          />
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">AskAlert share of inspection fee %</label>
          <Input
            type="number"
            defaultValue={c.insp_fee_platform_share_pct}
            disabled={locked}
            min={0} max={100} step={0.5}
            onChange={(e) => setSettings((s) => ({ ...s, insp_fee_platform_share_pct: parseFloat(e.target.value) }))}
          />
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Smallest share of inspection fee (₦)</label>
          <Input
            type="number"
            defaultValue={formatKobo(c.insp_fee_platform_min_minor)}
            disabled={locked}
            min={0} step={100}
            onChange={(e) => setSettings((s) => ({ ...s, insp_fee_platform_min_minor: parseKobo(e.target.value) ?? 0 }))}
          />
        </div>
        <div className="flex items-center gap-2 col-span-2">
          <input
            type="checkbox"
            id="vat_enabled"
            defaultChecked={c.vat_enabled}
            disabled={locked}
            onChange={(e) => setSettings((s) => ({ ...s, vat_enabled: e.target.checked }))}
          />
          <label htmlFor="vat_enabled" className="text-xs">VAT enabled</label>
          <input
            type="checkbox"
            id="prices_include_vat"
            defaultChecked={c.prices_include_vat}
            disabled={locked}
            onChange={(e) => setSettings((s) => ({ ...s, prices_include_vat: e.target.checked }))}
          />
          <label htmlFor="prices_include_vat" className="text-xs">Prices include VAT (plans/credits)</label>
        </div>
        <div className="col-span-2 rounded-lg border border-border/60 p-3">
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="buyer_pays_booking_vat"
              defaultChecked={c.buyer_pays_booking_vat ?? true}
              disabled={locked}
              onChange={(e) => setSettings((s) => ({ ...s, buyer_pays_booking_vat: e.target.checked }))}
            />
            <label htmlFor="buyer_pays_booking_vat" className="text-xs font-semibold">
              Buyer pays VAT on the AskAlert service fee (bookings)
            </label>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            On: the VAT on AskAlert&apos;s commission is added to the buyer&apos;s total for inspection fees,
            balances, service payments and extra work. Off: the VAT is taken from the vendor&apos;s share and the
            buyer pays the stage amount only. Needs &quot;VAT enabled&quot; to have any effect. Applies to new invoices.
          </p>
        </div>
      </div>

      {/* Fee bearers */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold mb-1">Collection fee bearer</label>
          <select
            className="w-full rounded-md border border-input bg-background px-2 py-1 text-xs"
            defaultValue={c.processor_fee_bearer}
            disabled={locked}
            onChange={(e) => setSettings((s) => ({ ...s, processor_fee_bearer: e.target.value }))}
          >
            <option value="platform">Platform (AskAlert absorbs)</option>
            <option value="vendor">Vendor</option>
            <option value="buyer">Buyer</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Payout fee bearer</label>
          <select
            className="w-full rounded-md border border-input bg-background px-2 py-1 text-xs"
            defaultValue={c.payout_fee_bearer}
            disabled={locked}
            onChange={(e) => setSettings((s) => ({ ...s, payout_fee_bearer: e.target.value }))}
          >
            <option value="vendor">Vendor (deducted from payout)</option>
            <option value="platform">Platform (AskAlert absorbs)</option>
          </select>
        </div>
      </div>

      {/* Staged fee */}
      <div>
        <h3 className="text-xs font-semibold mb-2">Staged payment fee (sandbox only)</h3>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block text-xs mb-1">Fee %</label>
            <Input
              type="number"
              defaultValue={c.staged_fee_pct}
              disabled={locked}
              min={0} max={100} step={0.1}
              onChange={(e) => setSettings((s) => ({ ...s, staged_fee_pct: parseFloat(e.target.value) }))}
            />
          </div>
          <div>
            <label className="block text-xs mb-1">Min fee (₦)</label>
            <Input
              type="number"
              defaultValue={formatKobo(c.staged_fee_min_minor)}
              placeholder="Unset (no floor)"
              disabled={locked}
              min={0} step={1}
              onChange={(e) => setSettings((s) => ({ ...s, staged_fee_min_minor: parseKobo(e.target.value) }))}
            />
          </div>
          <div>
            <label className="block text-xs mb-1">Max fee (₦)</label>
            <Input
              type="number"
              defaultValue={formatKobo(c.staged_fee_max_minor)}
              placeholder="Unset (no ceiling)"
              disabled={locked}
              min={0} step={1}
              onChange={(e) => setSettings((s) => ({ ...s, staged_fee_max_minor: parseKobo(e.target.value) }))}
            />
          </div>
        </div>
      </div>

      {/* VAT timing */}
      <div>
        <label className="block text-xs font-semibold mb-1">VAT on credit packs</label>
        <select
          className="w-full rounded-md border border-input bg-background px-2 py-1 text-xs"
          defaultValue={c.vat_on_credits_timing}
          disabled={locked}
          onChange={(e) => setSettings((s) => ({ ...s, vat_on_credits_timing: e.target.value }))}
        >
          <option value="at_sale">At sale (conservative, default)</option>
          <option value="at_use">At use (requires accountant approval)</option>
        </select>
        <p className="mt-1 text-xs text-muted-foreground">
          Confirm VAT timing on prepaid credits with your accountant before changing this.
        </p>
      </div>

      {!locked && (
        <>
          <div>
            <label className="block text-xs font-semibold mb-1">
              Reason for change <span className="text-destructive">*</span>
            </label>
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. FGN VAT rate change Jan 2027"
            />
          </div>
          <Gate rpc="admin_update_rate_settings"><Button size="md" onClick={() => void save()} disabled={busy || !note.trim()}>
            {busy ? 'Saving…' : 'Save new rate row'}
          </Button></Gate>
        </>
      )}

      {notice && (
        <p className="text-xs text-muted-foreground">{notice}</p>
      )}
    </section>
  );
}
