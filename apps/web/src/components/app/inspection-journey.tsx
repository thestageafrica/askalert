'use client';

import { useEffect, useState } from 'react';
import {
  INSPECTION_CREDIT_COPY,
  createInspectionBooking,
  createMoney,
  formatNaira,
  parseNairaInput,
  transitionInspection,
  type InspectionBooking,
} from '@askalert/payments/browser';
import { Button, Input } from '@askalert/ui';
import type { Quote } from '../../lib/app/types';

function storageKey(requestId: string, quoteId: string): string {
  return `askalert.inspection.v1:${requestId}:${quoteId}`;
}

function codeFrom(seed: string): string {
  let value = 0;
  for (const char of seed) {
    value = (value * 33 + char.charCodeAt(0)) % 10000;
  }
  return String(value).padStart(4, '0');
}

function loadBooking(requestId: string, quote: Quote): InspectionBooking {
  const key = storageKey(requestId, quote.id);
  if (typeof window !== 'undefined') {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      return JSON.parse(raw) as InspectionBooking;
    }
  }
  return createInspectionBooking({
    id: `${requestId}:${quote.id}`,
    feeMinor: quote.inspectionFeeMinor ?? quote.priceMinor,
    checkInCode: codeFrom(`${requestId}:${quote.id}`),
    creditValidDays: quote.creditValidDays ?? 14,
  });
}

export function InspectionJourney({
  requestId,
  quote,
  onClose,
}: {
  requestId: string;
  quote: Quote;
  onClose: () => void;
}) {
  const [booking, setBooking] = useState<InspectionBooking>(() => loadBooking(requestId, quote));
  const [code, setCode] = useState('');
  const [parts, setParts] = useState('20000');
  const [labour, setLabour] = useState('25000');
  const [other, setOther] = useState('0');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.localStorage.setItem(storageKey(requestId, quote.id), JSON.stringify(booking));
  }, [booking, quote.id, requestId]);

  const apply = (event: Parameters<typeof transitionInspection>[1]) => {
    const result = transitionInspection(booking, event);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setBooking(result.booking);
  };

  const fee = quote.inspectionFeeMinor ?? quote.priceMinor;
  const split = booking.split;

  return (
    <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Inspection</p>
          <h2 className="mt-1 text-lg font-extrabold text-foreground">{quote.vendorAlias}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {quote.verified ? 'Verified ID · Passport photo · Address check' : 'Verification in progress'}
            {' · '}
            {quote.rating.toFixed(1)} rating
            {quote.distanceKm != null ? ` · ${quote.distanceKm} km` : ''}
          </p>
        </div>
        <Button variant="ghost" className="min-h-11" onClick={onClose}>
          Close
        </Button>
      </div>

      <p className="mt-3 text-sm text-foreground">{INSPECTION_CREDIT_COPY}</p>
      <p className="mt-2 text-sm text-muted-foreground">
        Visit fee {formatNaira(createMoney(fee))}
        {quote.earliestSlot ? ` · Earliest ${quote.earliestSlot}` : ''}
        {quote.fromPriceMinor ? ` · Jobs from ${formatNaira(createMoney(quote.fromPriceMinor))}` : ''}
      </p>
      <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Status · {booking.state.replaceAll('_', ' ')}
      </p>

      {booking.state === 'INSPECTION_REQUESTED' ? (
        <Button className="mt-4 min-h-11 w-full" onClick={() => apply({ type: 'accept', eventId: 'accept' })}>
          Accept this vendor
        </Button>
      ) : null}
      {booking.state === 'ACCEPTED' ? (
        <Button className="mt-4 min-h-11 w-full" onClick={() => apply({ type: 'schedule', eventId: 'schedule' })}>
          Keep the earliest slot
        </Button>
      ) : null}
      {booking.state === 'SCHEDULED' ? (
        <Button
          className="mt-4 min-h-11 w-full"
          onClick={() =>
            apply({ type: 'pay_fee', eventId: 'pay_fee', at: new Date().toISOString() })
          }
        >
          Pay visit fee in sandbox
        </Button>
      ) : null}

      {booking.state === 'FEE_PAID' ? (
        <div className="mt-4 space-y-3">
          <p className="rounded-2xl bg-surface-subtle px-3 py-3 text-sm text-foreground">
            Read this code to the vendor when they arrive:{' '}
            <span className="font-extrabold tracking-widest">{booking.checkInCode}</span>
          </p>
          <label className="block text-sm font-bold" htmlFor="check-in-code">
            Vendor enters the code
          </label>
          <Input
            id="check-in-code"
            inputMode="numeric"
            maxLength={4}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 4))}
          />
          <Button
            className="min-h-11 w-full"
            onClick={() => apply({ type: 'arrive', eventId: 'arrive', code })}
          >
            Confirm arrival
          </Button>
        </div>
      ) : null}

      {booking.state === 'ARRIVED' ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-muted-foreground">Itemised quote. Parts, labour, and other.</p>
          <Input label="Parts (naira)" value={parts} onChange={(event) => setParts(event.target.value)} />
          <Input label="Labour (naira)" value={labour} onChange={(event) => setLabour(event.target.value)} />
          <Input label="Other (naira)" value={other} onChange={(event) => setOther(event.target.value)} />
          <Button
            className="min-h-11 w-full"
            onClick={() =>
              apply({
                type: 'submit_quote',
                eventId: 'quote',
                partsMinor: parseNairaInput(parts) ?? 0,
                labourMinor: parseNairaInput(labour) ?? 0,
                otherMinor: parseNairaInput(other) ?? 0,
                warrantyDays: 7,
                at: new Date().toISOString(),
              })
            }
          >
            Submit quote
          </Button>
        </div>
      ) : null}

      {booking.state === 'QUOTE_SUBMITTED' && booking.quote ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-foreground">
            Quote {formatNaira(createMoney(booking.quote.totalMinor))}. Warranty {booking.quote.warrantyDays} days.
          </p>
          <Button
            className="min-h-11 w-full"
            onClick={() =>
              apply({ type: 'approve_quote', eventId: 'approve', at: new Date().toISOString() })
            }
          >
            Approve quote
          </Button>
          <Button
            variant="secondary"
            className="min-h-11 w-full"
            onClick={() => apply({ type: 'close', eventId: 'decline_job' })}
          >
            Don&apos;t hire this vendor
          </Button>
          <p className="text-xs text-muted-foreground">
            If you do not hire them, the visit fee stays split. AskAlert keeps its share and the vendor keeps theirs.
          </p>
        </div>
      ) : null}

      {booking.state === 'QUOTE_APPROVED' && booking.quote ? (
        <Button
          className="mt-4 min-h-11 w-full"
          onClick={() => apply({ type: 'pay_job', eventId: 'pay_job', at: new Date().toISOString() })}
        >
          Pay the job in sandbox
        </Button>
      ) : null}

      {booking.state === 'CLOSED' && booking.quote ? (
        <p className="mt-4 text-sm text-foreground">
          No job. The visit fee stays split. AskAlert keeps its share and the vendor keeps theirs.
        </p>
      ) : null}

      {split && booking.state !== 'SCHEDULED' && booking.feePaidAt ? (
        <dl className="mt-4 space-y-1 text-sm">
          <div className="flex justify-between gap-3">
            <dt>Visit fee</dt>
            <dd>{formatNaira(createMoney(split.feeMinor))}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>AskAlert from the visit</dt>
            <dd>{formatNaira(createMoney(split.platformFeeMinor))}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>Vendor from the visit</dt>
            <dd>{formatNaira(createMoney(split.vendorFeeMinor))}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>You pay for the job</dt>
            <dd>{formatNaira(createMoney(split.buyerJobMinor))}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>AskAlert from the job</dt>
            <dd>{formatNaira(createMoney(split.platformJobMinor))}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>Vendor from the job</dt>
            <dd>{formatNaira(createMoney(split.vendorJobMinor))}</dd>
          </div>
          <div className="flex justify-between gap-3 font-bold">
            <dt>Vendor in total</dt>
            <dd>{formatNaira(createMoney(split.vendorTotalMinor))}</dd>
          </div>
        </dl>
      ) : null}

      {booking.state === 'JOB_PAID' ? (
        <Button className="mt-4 min-h-11 w-full" onClick={() => apply({ type: 'start', eventId: 'start' })}>
          Start the job
        </Button>
      ) : null}
      {booking.state === 'IN_PROGRESS' ? (
        <Button className="mt-4 min-h-11 w-full" onClick={() => apply({ type: 'complete', eventId: 'complete' })}>
          Mark the job done
        </Button>
      ) : null}
      {booking.state === 'COMPLETED' || booking.state === 'WARRANTY' ? (
        <Button
          variant="secondary"
          className="mt-4 min-h-11 w-full"
          onClick={() => apply({ type: 'fault_returned', eventId: `fault_${booking.warrantyRemedy ?? 'open'}` })}
        >
          Fault returned
        </Button>
      ) : null}
      {booking.warrantyRemedy ? (
        <p className="mt-3 text-sm text-muted-foreground">
          Remedy: {booking.warrantyRemedy.replaceAll('_', ' ')}. The vendor returns first, then another verified vendor, then a goodwill credit.
        </p>
      ) : null}

      {error ? <p className="mt-3 text-sm font-medium text-danger">{error}</p> : null}
    </section>
  );
}
