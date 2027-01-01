'use client';

import { useEffect, useRef, useState } from 'react';
import { PAYOUT_PARTS_COPY, TWO_PART_COPY } from '@askalert/core';
import { formatNaira } from '@askalert/payments/browser';
import { Button } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import { getPaymentInvoice, type PaymentInvoice } from '../../lib/checkout-remote';
import type { CheckoutFailure } from '../../lib/app/checkout-start';
import { singleFlight, usePayNow } from '../../lib/app/pay-now';
import { usePaymentSandbox } from '../../lib/app/payment-mode';
import { useProcessing, type MethodGroup } from '../../lib/app/processing-fee';
import { checkoutHref } from '../../lib/app/pull-up';
import { navigateStatic } from '../../lib/app/static-nav';
import { PlanSteps, usePaymentCheck } from '../booking/payout-parts';
import { BookingNotes } from './booking-notes';
import { InvoiceLineItems } from './invoice-line-items';
import { PaymentPullUp } from './payment-pull-up';
import { ProcessingFee } from './processing-fee';
import { RefundRules } from './refund-rules';

/** What is being paid for: a quote or a job price, which the buyer checks first, or an invoice that is already there. */
export type CheckoutTarget = { quoteId: string } | { bookingId: string } | { paymentId: string };
/** paymentId is null when the caller has already taken the buyer somewhere else. */
export type CheckoutStart = { ok: true; paymentId: string | null } | { ok: false; failure: CheckoutFailure };

const STEP = { check: 'Check your payment', invoice: 'Your invoice' } as const;
const OPEN = new Set(['pending', 'pending_payment', 'draft', 'failed']);
/** Still to pay, with its lines. Anything else is for the invoice page, which knows every state. */
const payable = (i: PaymentInvoice) => OPEN.has(i.status) && !i.is_expired && !i.lock_reason && Boolean(i.breakdown) && !i.dollar;

/**
 * The one checkout sheet. Its steps follow each other inside the same sheet: check the payment (and choose the parts), then the
 * invoice with the Pay button. There is one of these for a payment, and it sits above whatever refreshes on the page, so new
 * figures never close it, draw it again or lose a choice.
 */
export function CheckoutFlow({ target, onClose, heading = 'Payment', subheading = null, fallbackMinor = null, start, onOpenRequest }: {
  /** Null while closed. */
  target: CheckoutTarget | null;
  onClose: () => void;
  heading?: string;
  subheading?: string | null;
  /** The price to show until the server's figures arrive. */
  fallbackMinor?: number | null;
  /** Makes the invoice for the choice, or finds the one that is there. */
  start?: (startPct: number) => Promise<CheckoutStart>;
  onOpenRequest?: () => void;
}) {
  const key = target ? JSON.stringify(target) : null;
  const given = target && 'paymentId' in target ? target.paymentId : null;
  const sandbox = usePaymentSandbox();
  const { check, startPct, chooser, choosing, failed, ready, reload } = usePaymentCheck(target && !('paymentId' in target) ? target : null);
  const [made, setMade] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<CheckoutFailure | null>(null);
  const [asking, setAsking] = useState(false);
  const [group, setGroup] = useState<MethodGroup>('local');
  const [invoice, setInvoice] = useState<PaymentInvoice | null>(null);
  const [invoiceFailed, setInvoiceFailed] = useState(false);
  const flight = useRef<ReturnType<typeof singleFlight> | null>(null);
  flight.current ??= singleFlight();
  const shown = useRef(key);

  useEffect(() => {
    shown.current = key;
    setMade(null);
    setBusy(false);
    setFailure(null);
    setAsking(false);
    setGroup('local');
    flight.current?.free();
    return () => {
      shown.current = null;
    };
  }, [key]);

  const paymentId = given ?? made;
  const processing = useProcessing(paymentId);
  const { paying, failure: payFailure, pay } = usePayNow(paymentId);
  useEffect(() => {
    setInvoice(null);
    setInvoiceFailed(false);
    const client = authClient();
    if (!paymentId || !client) return;
    let live = true;
    void getPaymentInvoice(client, paymentId).then((r) => {
      if (!live) return;
      if (r.ok) setInvoice(r.invoice);
      else setInvoiceFailed(true);
    });
    return () => {
      live = false;
    };
  }, [paymentId]);

  /** Every way of closing comes here. A choice is not thrown away without asking. */
  const askToClose = () => {
    if (asking) setAsking(false);
    else if (choosing || made || group !== 'local') setAsking(true);
    else onClose();
  };

  const next = () =>
    flight.current?.run(async () => {
      if (!start) return false;
      setBusy(true);
      setFailure(null);
      const result = await start(startPct);
      if (shown.current !== key) return false;
      setBusy(false);
      if (!result.ok) {
        setFailure(result.failure);
        if (/^(plan|split)_/.test(result.failure.code)) reload();
      } else if (result.paymentId) setMade(result.paymentId);
      return false;
    });

  const question = asking ? <LeaveQuestion invoiced={paymentId !== null} onStay={() => setAsking(false)} onLeave={onClose} /> : null;
  const shell = { open: target !== null, onOpenChange: askToClose, sandbox, overlay: question };

  if (paymentId === null) {
    const action = failure?.action;
    return (
      <PaymentPullUp
        {...shell}
        title={STEP.check}
        heading={heading}
        subheading={subheading}
        amountMinor={check?.total_minor ?? fallbackMinor}
        check={check}
        disabled={target !== null && 'quoteId' in target ? startPct > 0 && !ready : !ready}
        busy={busy}
        error={failure?.text ?? (failed ? 'We could not load this payment. Close this and try again.' : null)}
        confirmLabel={action === 'continue' ? 'Continue payment' : action === 'sign_in' ? 'Sign in' : action === 'open_request' ? 'Open request' : 'Continue to invoice'}
        onConfirm={() => {
          if (action === 'sign_in') navigateStatic('/auth/sign-in/');
          else if (action === 'open_request') onOpenRequest?.();
          else void next();
        }}
      >
        {chooser}
        <p className="text-xs text-muted-foreground">
          {check?.processing_refund_line ? <strong className="text-foreground">{check.processing_refund_line} </strong> : null}
          {check
            ? 'The processing fee is for a Nigerian card or a transfer. Another way of paying can cost a little more, and you see it on the invoice before you pay.'
            : 'A payment processing fee, charged by our payment provider, is added at checkout and shown before you pay.'}
        </p>
        <RefundRules target={target && 'quoteId' in target ? { quoteId: target.quoteId } : null} />
      </PaymentPullUp>
    );
  }

  const breakdown = invoice?.breakdown ?? null;
  const canPay = invoice !== null && payable(invoice);
  const chosen = processing?.options.find((o) => o.group === group) ?? processing?.options[0];
  const totalMinor = chosen?.total_minor ?? breakdown?.total_minor ?? null;
  const openInvoice = () => navigateStatic(checkoutHref(paymentId));
  return (
    <PaymentPullUp
      {...shell}
      title={STEP.invoice}
      onBack={made ? () => { setMade(null); setGroup('local'); } : undefined}
      heading={breakdown?.for_label ?? invoice?.service_label ?? heading}
      subheading={invoice?.request_ref ? `Request ${invoice.request_ref}` : subheading}
      amountMinor={totalMinor}
      busy={paying}
      disabled={invoice === null && !invoiceFailed}
      error={payFailure?.error ?? (invoiceFailed ? 'Could not load this payment. You can still open the invoice.' : null)}
      confirmLabel={canPay && totalMinor !== null ? `Pay ${formatNaira({ amountKobo: totalMinor, currency: 'NGN' })} securely` : invoice === null && !invoiceFailed ? 'Loading your invoice…' : 'Open the invoice'}
      lines={breakdown ? <InvoiceLineItems breakdown={breakdown} processingFeeMinor={canPay ? (chosen?.fee_minor ?? 0) : 0} /> : null}
      footer={canPay ? (
        <p className="text-center text-xs text-muted-foreground">
          Secured by Flutterwave.{' '}
          <a href={checkoutHref(paymentId)} className="inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-2">See the full invoice</a>
        </p>
      ) : null}
      onConfirm={() => {
        if (payFailure?.code === 'not_signed_in') navigateStatic('/auth/sign-in/');
        else if (canPay) void pay(group);
        else openInvoice();
      }}
    >
      {invoice ? <BookingNotes invoice={invoice} /> : null}
      {breakdown?.payout_plan ? (
        <section className="rounded-2xl border border-border bg-card p-4 text-sm">
          <h3 className="font-bold text-foreground">{PAYOUT_PARTS_COPY.heading}</h3>
          <PlanSteps plan={breakdown.payout_plan} />
          <p className="mt-3 text-xs text-muted-foreground">{TWO_PART_COPY.onInvoice}</p>
        </section>
      ) : null}
      {canPay ? <ProcessingFee processing={processing} group={group} onChange={setGroup} /> : null}
      <RefundRules target={{ paymentId }} />
    </PaymentPullUp>
  );
}

function LeaveQuestion({ invoiced, onStay, onLeave }: { invoiced: boolean; onStay: () => void; onLeave: () => void }) {
  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="leave-title" aria-describedby="leave-body" className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 shadow-xl">
      <h3 id="leave-title" className="text-lg font-bold text-foreground">Leave without paying?</h3>
      <p id="leave-body" className="mt-2 text-sm text-muted-foreground">
        {invoiced ? 'You have not been charged. The invoice stays open, so you can pay it later.' : 'You have not been charged. Your choices here are not kept.'}
      </p>
      <div className="mt-4 grid gap-2">
        <Button type="button" autoFocus className="min-h-11 w-full" onClick={onStay}>Stay here</Button>
        <Button type="button" variant="secondary" className="min-h-11 w-full" onClick={onLeave}>Leave</Button>
      </div>
    </div>
  );
}
