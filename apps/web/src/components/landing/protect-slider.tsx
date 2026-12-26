'use client';

import { useMemo } from 'react';
import { buildDirectSplitCheckout, createMoney, formatNaira } from '@askalert/payments/browser';
import { Card, Section, cn } from '@askalert/ui';
import {
  DEMO_COMMISSION_PCT,
  DEMO_FEE_BEARER,
  DEMO_PROCESSING_FEE_MINOR,
  DEMO_TOTAL_MINOR,
} from '../../lib/app/mock-data';

export function ProtectSlider() {
  const split = useMemo(
    () =>
      buildDirectSplitCheckout({
        totalMinor: DEMO_TOTAL_MINOR,
        currency: 'NGN',
        commissionPct: DEMO_COMMISSION_PCT,
        processingFeeMinor: DEMO_PROCESSING_FEE_MINOR,
        feeBearer: DEMO_FEE_BEARER,
        vendorSubaccountId: 'RS_demo_landing',
        txRef: 'landing_demo',
        redirectUrl: 'https://www.askalert.com/app/payment/return/',
        customer: { email: 'demo@askalert.ng' },
      }),
    [],
  );

  const total = createMoney(DEMO_TOTAL_MINOR);
  const commission = createMoney(split.commissionMinor);
  const vendorShare = createMoney(split.vendorShareMinor);

  return (
    <Section
      id="protect"
      eyebrow="Direct split"
      title="Pay once. Vendors get paid fairly."
      description="Flutterwave splits each payment: AskAlert keeps the commission, the vendor receives their share. AskAlert is not a bank and does not keep customer funds."
      className="scroll-mt-24"
    >
      <div className="grid gap-6 lg:grid-cols-[0.95fr_1.05fr] lg:items-stretch">
        <div className="space-y-4">
          <Card className="bg-navy-950 text-surface dark:bg-navy-900">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
              Why DIRECT_SPLIT?
            </p>
            <h3 className="mt-3 text-2xl font-extrabold tracking-tight">
              Clear money on every booking.
            </h3>
            <p className="mt-3 text-sm leading-relaxed text-surface/75">
              You pay the full job total. The payment partner routes the vendor share and AskAlert
              commission automatically. Bookings only advance after server verification.
            </p>
            <ul className="mt-5 space-y-3 text-sm text-surface/80">
              {[
                'One checkout — no surprise fees in the browser',
                'Vendor earnings match the published split',
                'Your contact stays private until payment',
              ].map((item) => (
                <li key={item} className="flex gap-2">
                  <span className="mt-1 size-1.5 shrink-0 rounded-full bg-orange-500" aria-hidden />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </Card>

          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { label: 'You pay', value: formatNaira(total), tone: 'bg-card' },
              {
                label: 'Vendor share',
                value: formatNaira(vendorShare),
                tone: 'bg-success/10 border-success/25',
              },
              {
                label: 'AskAlert commission',
                value: formatNaira(commission),
                tone: 'bg-orange-500/10 border-orange-500/25',
              },
            ].map((item) => (
              <Card key={item.label} className={cn('border p-4', item.tone)}>
                <p className="text-xs font-semibold text-muted-foreground">{item.label}</p>
                <p className="mt-2 text-lg font-extrabold tracking-tight text-foreground">
                  {item.value}
                </p>
              </Card>
            ))}
          </div>
        </div>

        <Card className="flex flex-col p-6 sm:p-8">
          <p className="text-sm font-bold text-foreground">Example split</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Example job total {formatNaira(total)}
          </p>
          <dl className="mt-8 space-y-3 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Total charged</dt>
              <dd className="font-semibold">{formatNaira(total)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Vendor share</dt>
              <dd className="font-semibold">{formatNaira(vendorShare)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">AskAlert commission</dt>
              <dd className="font-semibold">{formatNaira(commission)}</dd>
            </div>
          </dl>
          <p className="mt-8 rounded-2xl border border-border bg-surface-subtle p-4 text-sm text-muted-foreground dark:bg-navy-950/50">
            Staged or delayed payout modes stay off until written confirmation and a legal opinion
            are on file.
          </p>
        </Card>
      </div>
    </Section>
  );
}
