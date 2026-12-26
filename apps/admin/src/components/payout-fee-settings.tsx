'use client';

import { Gate } from './gate';
import { useState } from 'react';
import { z } from 'zod';
import { Button, Input } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';

const rangeSchema = z.object({
  up_to_minor: z.number().int().nullable(),
  fee_minor: z.number().int(),
  stamp_duty_minor: z.number().int(),
  confirmed: z.boolean().optional(),
});
const settingsSchema = z.object({ ranges: z.array(rangeSchema), min_payout_minor: z.number().int(), fee_share_limit_pct: z.number().int() });

type RangeText = { upTo: string | null; fee: string; stamp: string; confirmed: boolean };

/** Naira with up to two decimals to kobo. */
function toKobo(text: string): number | null {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}
const naira = (minor: number) => String(minor / 100);

export function PayoutFeeSettings({ locked }: { locked: boolean }) {
  const [ranges, setRanges] = useState<RangeText[] | null>(null);
  const [min, setMin] = useState('0');
  const [pct, setPct] = useState('50');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const { data } = await adminRpc(sb, 'admin_get_payout_fee_settings');
    const parsed = settingsSchema.safeParse(data);
    if (!parsed.success) { setNotice('The payout fee settings are not available yet. Apply the database update first.'); return; }
    setRanges(parsed.data.ranges.map((r) => ({
      upTo: r.up_to_minor === null ? null : naira(r.up_to_minor),
      fee: naira(r.fee_minor),
      stamp: naira(r.stamp_duty_minor),
      confirmed: r.confirmed ?? false,
    })));
    setMin(naira(parsed.data.min_payout_minor));
    setPct(String(parsed.data.fee_share_limit_pct));
  }

  async function save() {
    const sb = adminBrowserClient();
    if (!sb || !ranges) { setNotice('Sign in required.'); return; }
    const stored = ranges.map((r) => ({
      up_to_minor: r.upTo === null ? null : toKobo(r.upTo),
      fee_minor: toKobo(r.fee),
      stamp_duty_minor: toKobo(r.stamp),
      confirmed: r.confirmed,
    }));
    const minMinor = toKobo(min);
    const share = /^\d{1,3}$/.test(pct.trim()) ? Number(pct) : null;
    if (minMinor === null || share === null || stored.some((r, i) => r.fee_minor === null || r.stamp_duty_minor === null || (ranges[i]?.upTo !== null && r.up_to_minor === null))) {
      setNotice('Enter amounts in naira and the share as a whole percentage.');
      return;
    }
    const { error } = await adminRpc(sb, 'admin_set_payout_fee_settings', {
      p_ranges: stored, p_min_payout_minor: minMinor, p_fee_share_limit_pct: share, p_reason: reason.trim(),
    });
    setNotice(!error ? 'Saved. It applies to new payouts only.'
      : error.message.includes('permission_denied') ? 'Only a super admin can change this.' : `Not saved: ${error.message}`);
  }

  const change = (i: number, patch: Partial<RangeText>) =>
    setRanges((list) => list && list.map((r, n) => (n === i ? { ...r, ...patch } : r)));

  const title = <h2 className="text-sm font-extrabold text-foreground">Payout fee</h2>;
  if (!ranges) {
    return (
      <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
        {title}
        <Button size="md" variant="secondary" onClick={() => void load()}>Load payout fee settings</Button>
        {notice && <p className="text-xs text-muted-foreground">{notice}</p>}
      </section>
    );
  }

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      {title}
      <p className="text-xs text-muted-foreground">
        The vendor pays this: it comes off each payout sent by transfer. A change needs a reason, is audited and applies to
        new payouts only. Enter stamp duty only if it applies to payouts.
      </p>
      {ranges.map((r, i) => (
        <fieldset key={i} className="space-y-2 text-xs">
          <legend className="font-semibold">
            {r.upTo === null ? 'All larger payouts' : `Range ${i + 1}`}
            {r.confirmed ? '' : ' (owner to confirm)'}
          </legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {r.upTo === null ? <span /> : (
              <Input label="Payouts up to (₦)" inputMode="decimal" disabled={locked} value={r.upTo} onChange={(e) => change(i, { upTo: e.target.value })} />
            )}
            <Input label="Fee (₦)" inputMode="decimal" disabled={locked} value={r.fee} onChange={(e) => change(i, { fee: e.target.value })} />
            <Input label="Stamp duty (₦)" inputMode="decimal" disabled={locked} value={r.stamp} onChange={(e) => change(i, { stamp: e.target.value })} />
          </div>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" disabled={locked} checked={r.confirmed} onChange={(e) => change(i, { confirmed: e.target.checked })} />
            Confirmed against Flutterwave&apos;s published figures
          </label>
        </fieldset>
      ))}
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Minimum payout (₦)" inputMode="decimal" disabled={locked} value={min} onChange={(e) => setMin(e.target.value)} />
        <Input label="Wait if the fee is at least this share of the payout (%)" inputMode="numeric" disabled={locked} value={pct} onChange={(e) => setPct(e.target.value)} />
      </div>
      {!locked && (
        <>
          <Input label="Reason for change" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Gate rpc="admin_set_payout_fee_settings"><Button size="md" disabled={reason.trim().length < 3} onClick={() => void save()}>Save payout fee settings</Button></Gate>
        </>
      )}
      {notice && <p className="text-xs text-muted-foreground">{notice}</p>}
    </section>
  );
}
