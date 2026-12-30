'use client';

import { useEffect, useState } from 'react';
import { formatNaira } from '@askalert/payments/browser';
import { authClient } from '../../lib/auth/supabase-auth';
import type { PaymentInvoice } from '../../lib/checkout-remote';
import { RENT_NOTICE, fetchBookingPlan } from '../../lib/app/booking-plan';

function naira(minor: number): string {
  return formatNaira({ amountKobo: minor, currency: 'NGN' });
}

/** Money notes for booking payments: credit toward the job, what the vendor receives, extra work. */
export function BookingNotes({ invoice }: { invoice: PaymentInvoice }) {
  // A viewing fee is the whole charge, so the usual 'credited toward the job' note would be wrong.
  const [viewing, setViewing] = useState<boolean | null>(null);
  const bookingId = invoice.purpose === 'inspection_fee' ? (invoice.booking_id ?? null) : null;
  useEffect(() => {
    const client = authClient();
    if (!bookingId || !client) return;
    void fetchBookingPlan(client, bookingId).then((r) => setViewing(r.ok && Boolean(r.plan.viewing)));
  }, [bookingId]);

  const bd = invoice.breakdown;
  const vr = invoice.vendor_receive;
  const credit = invoice.credited_fee_minor ?? 0;
  const extras = invoice.extra_work ?? [];
  const showBalance = invoice.purpose === 'inspection_balance' && invoice.job_price_minor != null && credit > 0;
  const quote = invoice.job_quote ?? null;
  if (!showBalance && !vr && !quote && extras.length === 0 && invoice.purpose !== 'inspection_fee') return null;
  return (
    <div className="space-y-3 rounded-xl border border-border bg-muted/20 px-4 py-3 text-sm">
      {invoice.purpose === 'inspection_fee' && (!bookingId || viewing !== null) && (
        <p className="text-muted-foreground">
          {viewing ? `This fee is for the viewing only. ${RENT_NOTICE}` : 'If you go ahead with this vendor, this fee is credited toward the job price.'}
        </p>
      )}
      {quote && (
        <div className="space-y-1">
          <p className="font-semibold text-foreground">Accepted price, version {quote.version}</p>
          <dl className="space-y-1">
            {quote.items.map((item, i) => (
              <div key={i} className="flex justify-between gap-3"><dt className="min-w-0 break-words text-muted-foreground">{item.name}</dt><dd className="shrink-0 tabular-nums">{naira(item.amount_minor)}</dd></div>
            ))}
          </dl>
          {quote.note ? <p className="break-words text-muted-foreground">{quote.note}</p> : null}
        </div>
      )}
      {showBalance && bd && (
        <dl className="space-y-1">
          <div className="flex justify-between"><dt className="text-muted-foreground">Job price</dt><dd className="tabular-nums">{naira(invoice.job_price_minor ?? 0)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">Inspection fee already paid</dt><dd className="tabular-nums">−{naira(credit)}</dd></div>
          <div className="flex justify-between font-bold"><dt>Balance now</dt><dd className="tabular-nums">{naira(bd.total_minor)}</dd></div>
        </dl>
      )}
      {extras.length > 0 && (
        <div className="space-y-1">
          <p className="font-semibold text-foreground">Extra work</p>
          {extras.map((x) => (
            <p key={x.id} className="text-muted-foreground">
              {naira(x.amount_minor)}: {x.reason}. Approved by {x.approved_by === 'admin' ? 'AskAlert' : x.approved_by === 'buyer' ? 'the buyer' : 'no one yet'}. New job total {naira(x.new_total_minor)}.
            </p>
          ))}
        </div>
      )}
      {vr && (
        <dl className="space-y-1">
          <p className="font-semibold text-foreground">What you receive</p>
          <div className="flex justify-between"><dt className="text-muted-foreground">Payment</dt><dd className="tabular-nums">{naira(vr.amount_minor)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">AskAlert commission</dt><dd className="tabular-nums">−{naira(vr.commission_minor)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">VAT on commission</dt><dd className="tabular-nums">−{naira(vr.vat_minor)}</dd></div>
          <div className="flex justify-between font-bold"><dt>You receive</dt><dd className="tabular-nums">{naira(vr.vendor_amount_minor)}</dd></div>
        </dl>
      )}
    </div>
  );
}
