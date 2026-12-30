'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { adminRpc } from '../lib/admin-rpc';
import { formatNairaFromKobo } from '../lib/format-naira';
import { paymentHref } from '../lib/payment-links';
import { PART_TONE, partStateName, stagedPayoutSchema, triggerName, type StagedPayout } from '../lib/staged-payout';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ErrorState, LoadingRows, Notice, PageHeader, Panel, StatusBadge } from './admin-ui';

/** The switch, the two settings and the bookings that use it. References and amounts only: no names, phones or account numbers. */
export function StagedPayoutBody({ data }: { data: StagedPayout }) {
  return (
    <>
      <Panel title="Switch and settings">
        <div className="space-y-2 text-sm">
          <p>{data.on ? 'On: before the invoice a buyer can choose how much is released when the job starts.' : 'Off: every new booking is one payment and one payout.'} Bookings already paid in parts finish as agreed, whatever the switch says.</p>
          <dl className="grid gap-2 sm:grid-cols-2">
            <div><dt className="text-muted-foreground">Two-part payment fee</dt><dd className="font-extrabold">{data.fee_pct}% of the part released after the job, plus VAT</dd></div>
            <div><dt className="text-muted-foreground">Largest early share</dt><dd className="font-extrabold">{data.max_pct}%</dd></div>
          </dl>
          <p>Turn it on or off under <Link className="font-bold underline" href="/settings/?tab=features">Settings, Features</Link>. A super admin changes the two settings under <Link className="font-bold underline" href="/usage-costs/">Usage costs and limits</Link>.</p>
          {data.wording_on && !data.on ? <Notice tone="warning">The public wording about paying in stages is on, but paying in parts is off. Turn the wording off, or this on.</Notice> : null}
        </div>
      </Panel>
      <Panel title="Bookings paid in parts" description="The newest 100. Amounts for each part are the vendor’s share, before the transfer fee.">
        {data.bookings.length === 0 ? <p className="text-sm text-muted-foreground">No booking has used it yet.</p> : (
          <ul className="space-y-3">
            {data.bookings.map((b) => (
              <li key={b.payment_id} className="space-y-2 rounded-2xl border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={paymentHref(b.payment_id)} className="inline-flex min-h-11 items-center font-extrabold underline">{b.request_ref ?? 'Open payment'}</Link>
                  <p className="tabular-nums">{b.start_pct}% at the start. Job {formatNairaFromKobo(b.job_minor)}. Fee {formatNairaFromKobo(b.fee_minor + b.fee_vat_minor)}</p>
                </div>
                <ol className="space-y-1">
                  {b.parts.map((p) => (
                    <li key={p.no} className="flex flex-wrap items-center justify-between gap-2">
                      <span>{triggerName(p.trigger)}{p.pct === null ? '' : ` (${p.pct}%)`}: <span className="tabular-nums">{formatNairaFromKobo(p.amount_minor)}</span></span>
                      <StatusBadge tone={PART_TONE[p.state] ?? 'neutral'}>{partStateName(p.state)}</StatusBadge>
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

export function StagedPayoutView() {
  const [data, setData] = useState<StagedPayout | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return setFailed(true);
    const page = await adminRpc(sb, 'admin_get_staged_payout');
    const parsed = stagedPayoutSchema.safeParse(page.data);
    setFailed(Boolean(page.error) || !parsed.success);
    if (parsed.success) setData(parsed.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  if (failed) return <ErrorState message="Could not load this page. Try again." onRetry={() => void load()} />;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Payouts" title="Paying in parts" description="The buyer pays once and can choose to have one part released when the job starts and the rest when it is done."
        badges={data ? <StatusBadge status={data.on ? 'active' : 'off'}>{data.on ? 'On' : 'Off'}</StatusBadge> : undefined} />
      {data ? <StagedPayoutBody data={data} /> : <LoadingRows rows={4} label="Loading" />}
    </div>
  );
}
