'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, Skeleton, cn } from '@askalert/ui';
import { formatNaira, getPurposeConfig } from '@askalert/payments/browser';
import { authClient } from '../../lib/auth/supabase-auth';
import { withNext } from '../../lib/auth/safe-next';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { navigateStatic, requestHref } from '../../lib/app/static-nav';
import {
  invoiceTotals,
  cancelPaymentInvoice,
  getPaymentInvoice,
  initiatePaymentAttempt,
  reconcilePayment,
  renewExpiredPayment,
  type BreakdownSnapshot,
  type PaymentInvoice,
} from '../../lib/checkout-remote';
import { RENT_NOTICE, fetchBookingPlan } from '../../lib/app/booking-plan';
import { InvoiceLineItems } from '../../components/app/invoice-line-items';
import { DollarNote } from '../../components/club/dollar';
import { dollars } from '../../lib/app/club';
import { RefundRules } from '../../components/app/refund-rules';
import { PAYOUT_PARTS_COPY, TWO_PART_COPY } from '@askalert/core';
import { PlanSteps } from '../../components/booking/payout-parts';
import { ProcessingFee } from '../../components/app/processing-fee';
import { cancelHeldPayment, fetchDifferencePayment, useProcessing, type MethodGroup } from '../../lib/app/processing-fee';
import { legacyBreakdown } from '../../lib/app/invoice-fallback';
import { pollRemotePaymentStatus } from '../../lib/app/buyer-remote';
import { PlanRefundNote } from '../../components/app/plan-refund-note';
import { PurchaseReturn } from '../../components/app/purchase-return';
import { isPurchase } from '../../lib/app/purchase-return';

// â"€â"€ Helpers â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€

function naira(minor: number): string {
  return formatNaira({ amountKobo: minor, currency: 'NGN' });
}

type StatusVariant = 'unpaid' | 'processing' | 'paid' | 'failed' | 'expired' | 'cancelled' | 'refunded' | 'partly_refunded' | 'difference_due';

/** The card cost more to process than the fee shown: pay the difference, or cancel for a refund. */
function FeeShortfall({ paymentId }: { paymentId: string }) {
  const [difference, setDifference] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);
  useEffect(() => {
    const client = authClient();
    if (client) void fetchDifferencePayment(client, paymentId).then(setDifference);
  }, [paymentId]);
  return (
    <div className="space-y-3 rounded-xl border border-warning/40 p-4 text-sm">
      {cancelled ? (
        <p>Cancelled. Your refund, less the provider&apos;s fee, is waiting for our team to approve it.</p>
      ) : (
        <>
          <p>
            Your payment arrived, but your card cost more to process than the fee shown. Nothing starts until the
            difference is paid.
          </p>
          {difference && (
            <Button size="lg" variant="primary" className="w-full" onClick={() => window.location.assign(`/checkout/?id=${difference}`)}>
              Pay the difference
            </Button>
          )}
          <Button
            size="md"
            variant="secondary"
            className="w-full"
            onClick={() => {
              const client = authClient();
              if (client) void cancelHeldPayment(client, paymentId).then((ok) => setCancelled(ok));
            }}
          >
            Cancel and get a refund
          </Button>
        </>
      )}
    </div>
  );
}

function statusVariant(status: string, lockReason?: string | null): StatusVariant {
  if (status === 'refunded' || lockReason === 'refunded') return 'refunded';
  if (status === 'partially_refunded' || lockReason === 'partly_refunded') return 'partly_refunded';
  if (lockReason === 'booking_closed') return 'cancelled';
  if (status === 'fee_shortfall') return 'difference_due';
  if (status === 'paid')     return 'paid';
  if (status === 'processing') return 'processing';
  if (status === 'failed')   return 'failed';
  if (status === 'expired')  return 'expired';
  if (status === 'cancelled') return 'cancelled';
  return 'unpaid';
}

function ExpiryCountdown({ expiresAt }: { expiresAt: string }) {
  const [remaining, setRemaining] = useState('');

  useEffect(() => {
    const update = () => {
      const diff = Math.max(0, new Date(expiresAt).getTime() - Date.now());
      const h = Math.floor(diff / 3_600_000);
      const m = Math.floor((diff % 3_600_000) / 60_000);
      const s = Math.floor((diff % 60_000) / 1_000);
      if (diff === 0) { setRemaining('Expired'); return; }
      if (h > 0) setRemaining(`${h}h ${m}m remaining`);
      else if (m > 0) setRemaining(`${m}m ${s}s remaining`);
      else setRemaining(`${s}s remaining`);
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [expiresAt]);

  return <span className="text-xs text-muted-foreground tabular-nums">{remaining}</span>;
}

// â"€â"€ Status chip â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€

function StatusChip({ variant }: { variant: StatusVariant }) {
  const cls: Record<StatusVariant, string> = {
    unpaid:     'bg-warning/15 text-warning-foreground border-warning/30',
    difference_due: 'bg-warning/15 text-warning-foreground border-warning/30',
    processing: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20 animate-pulse',
    paid:       'bg-green-500/15 text-green-700 dark:text-green-400 border-green-500/30',
    failed:     'bg-destructive/10 text-destructive border-destructive/30',
    expired:    'bg-muted text-muted-foreground border-border',
    cancelled:  'bg-muted text-muted-foreground border-border',
    refunded:   'bg-muted text-muted-foreground border-border',
    partly_refunded: 'bg-muted text-muted-foreground border-border',
  };
  const labels: Record<StatusVariant, string> = {
    unpaid: 'Unpaid', difference_due: 'Difference due', processing: 'Processing…', paid: 'Paid',
    failed: 'Failed', expired: 'Expired', cancelled: 'Cancelled',
    refunded: 'Refunded', partly_refunded: 'Partly refunded',
  };
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold', cls[variant])}>
      {labels[variant]}
    </span>
  );
}

// â"€â"€ Line items table â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€

/** Money notes for booking payments: credit toward the job, what the vendor receives, extra work. */
function BookingNotes({ invoice }: { invoice: PaymentInvoice }) {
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

// â"€â"€ Success animation â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€

/** The home of the side this invoice was bought on. */
const homeOf = (invoice: Pick<PaymentInvoice, 'side'>) => (invoice.side === 'vendor' ? '/vendor/' : '/app/');

function PaidState({
  invoice,
  onViewInvoice,
}: {
  invoice: PaymentInvoice;
  onViewInvoice: () => void;
}) {
  const bd = invoice.breakdown;
  const cfg = getPurposeConfig(invoice.purpose);
  return (
    <div className="flex flex-col items-center gap-5 py-10 text-center">
      <span
        role="img"
        aria-label="Payment confirmed"
        className="flex size-14 items-center justify-center rounded-2xl bg-green-500/15 text-3xl animate-[bounce_0.6s_ease-out_1]"
      >
        ✓
      </span>
      <div>
        <p className="text-xl font-extrabold text-foreground">Payment confirmed</p>
        <p className="mt-1 text-sm text-muted-foreground">{cfg.receipt}</p>
      </div>
      {invoice.receipt_number && (
        <p className="text-xs text-muted-foreground">Receipt #{invoice.receipt_number}</p>
      )}
      {invoice.invoice_number && (
        <p className="text-xs text-muted-foreground">Tax invoice #{invoice.invoice_number}</p>
      )}
      {bd && (
        <p className="text-2xl font-extrabold text-foreground tabular-nums">{naira(invoiceTotals(invoice).totalMinor)}</p>
      )}
      {invoiceTotals(invoice).feeMinor > 0 && (
        <p className="text-xs text-muted-foreground">Includes a {naira(invoiceTotals(invoice).feeMinor)} payment processing fee</p>
      )}
      <div className="flex w-full max-w-sm flex-col gap-2">
        <Button size="lg" variant="primary" onClick={onViewInvoice}>
          View invoice
        </Button>
        <Button size="md" variant="secondary" onClick={() => navigateStatic(homeOf(invoice))}>
          {invoice.side === 'vendor' ? 'Back to my business' : 'Back to my requests'}
        </Button>
      </div>
    </div>
  );
}

// â"€â"€ Main page â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€

const FRESH_ATTEMPT_MS = 15 * 60 * 1000; // 15 minutes

function CheckoutBody() {
  const searchParams = useSearchParams();
  const paymentId = (searchParams.get('id') ?? searchParams.get('payment')) ?? '';
  const urlStatus  = searchParams.get('status') ?? '';   // from Flutterwave redirect
  const urlTxRef   = searchParams.get('tx_ref') ?? '';   // passed to reconcile-payment

  const [invoice, setInvoice]       = useState<PaymentInvoice | null>(null);
  // Older payments were made without an invoice snapshot; the amount then comes from the payment row.
  const [fallbackBd, setFallbackBd]  = useState<BreakdownSnapshot | null>(null);
  const [loading, setLoading]       = useState(true);
  const [paying, setPaying]         = useState(false);
  const [methodGroup, setMethodGroup] = useState<MethodGroup>('local');
  const processing = useProcessing(paymentId || null, invoice?.status);
  const chargeMinor = (processing?.options.find((o) => o.group === methodGroup) ?? processing?.options[0])?.total_minor;
  const [cancelling, setCancelling] = useState(false);
  const [loadError, setLoadError]   = useState<string | null>(null);
  const [payError, setPayError]         = useState<string | null>(null);
  const [payErrorCode, setPayErrorCode] = useState<string | null>(null);
  const [confirming, setConfirming]     = useState(false);
  // slowPoll: shown after 2 min of Confirming with no resolution
  const [slowPoll, setSlowPoll]         = useState(false);
  // staleProcessing: processing with no fresh open attempt — show Pay again
  const [staleProcessing, setStaleProcessing] = useState(false);
  // Allow manual override from "Pay again" in slowPoll UI
  const [forcePayAgain, setForcePayAgain] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [renewError, setRenewError] = useState<string | null>(null);
  // Success splash only after Flutterwave return — not when reopening a paid invoice
  const [celebratePaid, setCelebratePaid] = useState(
    () => urlStatus === 'successful' || urlStatus === 'completed',
  );
  // What the provider put in the address, kept after the address is tidied.
  const [returned] = useState(() => ({ status: urlStatus, txRef: urlTxRef }));
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slowRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stripReturnParams = () => {
    if (typeof window === 'undefined') return;
    if (!urlStatus && !urlTxRef) return;
    window.history.replaceState({}, '', `/checkout/?id=${encodeURIComponent(paymentId)}`);
  };

  /** Sign-in, then back here with what the provider put in the address. */
  const signInHref = () => withNext('/auth/sign-in/', `/checkout/${window.location.search}`);

  const stopPoll = () => {
    if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null; }
    if (slowRef.current) { clearTimeout(slowRef.current); slowRef.current = null; }
  };

  const loadInvoice = async (quiet = false) => {
    if (!quiet) setLoading(true);
    const client = authClient();
    if (!webSupabaseEnabled() || !client) {
      setLoadError('Please sign in to view this invoice.');
      setLoading(false);
      return null;
    }
    // A full page load after the provider can find no session (another browser or an installed app). Sign in, then back here.
    const { data: auth } = await client.auth.getSession();
    if (!auth.session) {
      navigateStatic(signInHref());
      return null;
    }
    const result = await getPaymentInvoice(client, paymentId);
    if (!quiet) setLoading(false);
    if (!result.ok) {
      if (result.code === 'not_signed_in') navigateStatic(signInHref());
      setLoadError(result.error);
      return null;
    }
    const inv = result.invoice;
    setInvoice(inv);
    // Determine stale-processing state: processing with no open attempt or stale attempt
    if (inv.status === 'processing') {
      const attemptAge = inv.attempt_created_at
        ? Date.now() - new Date(inv.attempt_created_at).getTime()
        : Infinity;
      const hasOpenAttempt = inv.attempt_status === 'open';
      setStaleProcessing(!hasOpenAttempt || attemptAge >= FRESH_ATTEMPT_MS);
    } else {
      setStaleProcessing(false);
    }
    return inv;
  };

  useEffect(() => {
    const client = authClient();
    if (!invoice || invoice.breakdown || !client) return;
    const label = getPurposeConfig(invoice.purpose).forLabel;
    void pollRemotePaymentStatus(client, invoice.id).then((r) => {
      if (r.ok) setFallbackBd(legacyBreakdown(label, invoice.purpose, r.status.amount_minor));
    });
  }, [invoice]);

  // Initial load
  useEffect(() => {
    if (!paymentId) { setLoading(false); setLoadError('No invoice ID.'); return; }
    void loadInvoice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentId]);

  // After Flutterwave redirect: reconcile server-side, then poll with backoff.
  // Never trust the URL status parameter — always confirm from the server.
  useEffect(() => {
    if (!urlStatus || !invoice) return;
    if (invoice.status === 'paid' || isPurchase(invoice.purpose)) return;
    if (urlStatus !== 'successful' && urlStatus !== 'completed' && urlStatus !== 'cancelled') return;

    if (urlStatus === 'cancelled') {
      // Cancelled — reconcile to close the attempt and return to pending_payment
      const client = authClient();
      if (client) void reconcilePayment(client, paymentId, urlTxRef || undefined).then(() => loadInvoice(true));
      return;
    }

    setConfirming(true);

    const BACKOFF_MS = [2_000, 4_000, 8_000, 15_000, 30_000];
    let backoffIdx = 0;
    const deadline = Date.now() + 120_000;

    const doPoll = async () => {
      const updated = await loadInvoice(true);
      if (updated && updated.status !== 'processing') {
        setConfirming(false);
        setSlowPoll(false);
        stopPoll();
        return;
      }
      if (Date.now() >= deadline) {
        // Timed out — reconcile once more (closes stale attempt, returns to payable)
        const client = authClient();
        if (client) {
          const r = await reconcilePayment(client, paymentId, urlTxRef || undefined);
          if (r.ok && (r.outcome === 'pending_payment' || r.outcome === 'paid')) {
            await loadInvoice(true);
            setConfirming(false);
            setSlowPoll(false);
            stopPoll();
            return;
          }
        }
        setSlowPoll(true);
        stopPoll();
        return;
      }
      const delay = BACKOFF_MS[Math.min(backoffIdx++, BACKOFF_MS.length - 1)];
      pollRef.current = setTimeout(doPoll, delay);
    };

    // Immediately reconcile (no need to wait for webhook)
    const client = authClient();
    if (client) {
      void reconcilePayment(client, paymentId, urlTxRef || undefined).then(async (res) => {
        if (res.ok && (res.outcome === 'paid' || res.outcome === 'already_paid')) {
          await loadInvoice(true);
          setConfirming(false);
          setSlowPoll(false);
        } else if (res.ok && res.outcome === 'pending_payment') {
          // Closed stale attempt — show invoice with Pay button
          await loadInvoice(true);
          setConfirming(false);
          setSlowPoll(false);
        } else {
          // Still processing or error — start backoff poll
          pollRef.current = setTimeout(doPoll, 2_000);
        }
      });
    } else {
      pollRef.current = setTimeout(doPoll, 2_000);
    }

    slowRef.current = setTimeout(() => { setSlowPoll(true); stopPoll(); }, 120_000);
    return stopPoll;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlStatus, invoice?.id]);

  // Auto-poll while in processing state (page loaded directly, no urlStatus).
  // If the attempt is fresh (<15 min): poll with backoff up to 2 min.
  // If stale: show Pay again immediately (no polling).
  useEffect(() => {
    if (invoice?.status !== 'processing') return;
    if (urlStatus) return; // redirect effect handles this
    if (returned.status && isPurchase(invoice.purpose)) return;

    if (staleProcessing) {
      // Don't start polling — the stale UI lets buyer pay again
      return;
    }

    setConfirming(true);

    const BACKOFF_MS = [3_000, 6_000, 12_000, 20_000, 30_000];
    let backoffIdx = 0;
    const deadline = Date.now() + 120_000;

    const doPoll = async () => {
      const updated = await loadInvoice(true);
      if (updated && updated.status !== 'processing') {
        stopPoll();
        setConfirming(false);
        setSlowPoll(false);
        return;
      }
      if (updated && staleProcessing) {
        stopPoll();
        setConfirming(false);
        return;
      }
      if (Date.now() >= deadline) {
        // 2 min timeout — reconcile once to try closing the attempt
        const client = authClient();
        if (client) {
          const r = await reconcilePayment(client, paymentId);
          if (r.ok && r.outcome !== 'processing') {
            await loadInvoice(true);
            setConfirming(false);
            setSlowPoll(false);
            stopPoll();
            return;
          }
        }
        setSlowPoll(true);
        stopPoll();
        return;
      }
      const delay = BACKOFF_MS[Math.min(backoffIdx++, BACKOFF_MS.length - 1)];
      pollRef.current = setTimeout(doPoll, delay);
    };

    pollRef.current = setTimeout(doPoll, BACKOFF_MS[0]);
    slowRef.current = setTimeout(() => { setSlowPoll(true); stopPoll(); }, 120_000);
    return stopPoll;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoice?.status, urlStatus, staleProcessing]);

  const handlePay = async () => {
    setPayError(null);
    setPayErrorCode(null);
    setPaying(true);
    const client = authClient();
    if (!client) { setPayError('Please sign in to pay.'); setPaying(false); return; }
    const result = await initiatePaymentAttempt(client, paymentId, methodGroup);
    setPaying(false);
    if (!result.ok) {
      if (result.code === 'not_signed_in') {
        navigateStatic(signInHref());
        return;
      }
      setPayError(result.error);
      setPayErrorCode(result.code);
      return;
    }
    window.location.assign(result.checkoutUrl);
  };

  const renewInvoice = async () => {
    const client = authClient();
    if (!client) return;
    setRenewing(true);
    setRenewError(null);
    const result = await renewExpiredPayment(client, paymentId);
    setRenewing(false);
    if (!result.ok) { setRenewError(result.error); return; }
    navigateStatic('/checkout/?id=' + encodeURIComponent(result.paymentId));
  };

  const handleCancel = async () => {
    if (!confirm('Cancel this invoice? You can create a new one later.')) return;
    setCancelling(true);
    const client = authClient();
    if (!client) { setCancelling(false); return; }
    await cancelPaymentInvoice(client, paymentId);
    setCancelling(false);
    void loadInvoice();
  };

  // â"€â"€ Render: loading â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€
  if (loading) {
    return (
      <main className="min-h-screen bg-background px-4 py-8 md:px-8">
        <div className="mx-auto max-w-2xl space-y-5">
          <Skeleton className="h-6 w-32 rounded-full" />
          <Skeleton className="h-48 w-full rounded-2xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
        </div>
      </main>
    );
  }

  // â"€â"€ Render: not found / error â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€
  if (!invoice || loadError) {
    return (
      <main className="min-h-screen bg-background flex items-center justify-center px-4">
        <div className="text-center space-y-4">
          <p className="text-muted-foreground">{loadError ?? 'Invoice not found.'}</p>
          <Button size="md" variant="secondary" onClick={() => navigateStatic('/app/')}>
            Back to app
          </Button>
        </div>
      </main>
    );
  }

  if ((returned.status || returned.txRef) && isPurchase(invoice.purpose)) {
    return <PurchaseReturn invoice={invoice} txRef={returned.txRef} urlStatus={returned.status} />;
  }

  const bd  = invoice.breakdown ?? fallbackBd;
  const cfg = getPurposeConfig(invoice.purpose);
  const sv  = statusVariant(invoice.status, invoice.lock_reason);
  const isExpired    = !(sv === 'paid') && (sv === 'expired' || invoice.is_expired === true);
  const isUnpaid     = sv === 'unpaid' && !isExpired;
  const isPaid       = sv === 'paid';
  // Confirming spinner: processing + fresh attempt, never once paid
  const isConfirming = !isPaid && ((sv === 'processing' && !staleProcessing) || confirming);
  const isCancelled  = sv === 'cancelled';
  const isFailed     = sv === 'failed';
  // Stale processing: show invoice with Pay button + banner
  const isStaleProcessing = (sv === 'processing' && staleProcessing && !confirming) || forcePayAgain;

  // Success splash only after Flutterwave return. Reopening a paid invoice shows details.
  if (isPaid && celebratePaid) {
    return (
      <main className="min-h-screen bg-background px-4 py-8 md:px-8">
        <div className="mx-auto max-w-2xl">
          <div className="mb-8 flex justify-center">
            <img src="/brand/AskAlert%20-Logo-1.png" alt="AskAlert" className="h-8 w-auto dark:brightness-200" />
          </div>
          <PaidState
            invoice={invoice}
            onViewInvoice={() => {
              setCelebratePaid(false);
              stripReturnParams();
            }}
          />
        </div>
      </main>
    );
  }

  // Render: confirming (fresh processing, under 15 min)
  if (isConfirming) {
    return (
      <main className="min-h-screen bg-background flex items-center justify-center px-4">
        <div className="text-center space-y-5 max-w-sm">
          <div className="inline-block h-10 w-10 rounded-full border-4 border-primary border-t-transparent animate-spin" role="status" aria-label="Confirming payment" />
          <p className="text-sm text-muted-foreground">Confirming your payment…</p>
          {!slowPoll ? (
            <p className="text-xs text-muted-foreground">This usually takes a few seconds.</p>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                We have not confirmed this payment yet.<br />
                If you were charged, it will update automatically.
              </p>
              {invoice?.pay_number && (
                <p className="text-xs font-mono text-muted-foreground">Ref: {invoice.pay_number}</p>
              )}
              <div className="flex flex-col gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSlowPoll(false);
                    setConfirming(true);
                    const client = authClient();
                    if (client) {
                      void reconcilePayment(client, paymentId, urlTxRef || undefined).then(async (res) => {
                        if (res.ok && (res.outcome === 'paid' || res.outcome === 'already_paid')) {
                          await loadInvoice(true);
                          setConfirming(false);
                        } else if (res.ok && res.outcome === 'pending_payment') {
                          await loadInvoice(true);
                          setConfirming(false);
                        } else {
                          await loadInvoice(true);
                          setConfirming(false);
                          setSlowPoll(true);
                        }
                      });
                    } else {
                      void loadInvoice().then(() => setConfirming(false));
                    }
                  }}
                >
                  Check again
                </Button>
                <button
                  type="button"
                  className="text-sm font-semibold text-primary underline underline-offset-2"
                  onClick={() => {
                    setConfirming(false);
                    setSlowPoll(false);
                    setForcePayAgain(true);
                  }}
                >
                  Pay again
                </button>
                <a href="/contact/" className="text-xs text-muted-foreground underline underline-offset-2">
                  Contact support
                </a>
              </div>
            </div>
          )}
        </div>
      </main>
    );
  }

  // â"€â"€ Render: invoice â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€
  return (
    <main className="min-h-screen bg-background">
      {/* Mobile: single column; Desktop: two-column */}
      <div className="mx-auto max-w-5xl px-4 py-8 md:px-8 md:py-12
                      md:grid md:grid-cols-[1fr_320px] md:gap-8 md:items-start">

        {/* â"€â"€ Left: invoice details â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€ */}
        <div className="space-y-6">
          {/* Logo + header */}
          <div className="mb-2">
            <img
              src="/brand/AskAlert%20-Logo-1.png"
              alt="AskAlert"
              className="h-8 w-auto dark:brightness-200"
            />
          </div>
          <div className="flex items-start justify-between gap-3">
            <div>
              {invoice.pay_number && (
                <p className="text-sm font-mono text-muted-foreground">
                  {invoice.pay_number}
                </p>
              )}
              <h1 className="mt-1.5 text-2xl font-extrabold text-foreground">
                {cfg.label}
              </h1>
              {invoice.request_ref ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  {invoice.service_label ? `${invoice.service_label} · ` : ''}Request {invoice.request_ref}
                  {invoice.request_id ? (
                    <>
                      {' · '}
                      <a href={requestHref(invoice.request_id)} className="font-semibold text-orange-text underline underline-offset-2">
                        View request
                      </a>
                    </>
                  ) : null}
                </p>
              ) : null}
              {invoice.plan_refund ? <PlanRefundNote refund={invoice.plan_refund} /> : invoice.lock_reason ? (
                <p className="mt-2 rounded-xl border border-border bg-muted/30 p-3 text-sm text-foreground" role="status">
                  {invoice.lock_reason === 'booking_closed'
                    ? 'This booking was cancelled, so this invoice can no longer be paid.'
                    : 'This payment was returned to you, so there is nothing more to pay on this invoice.'}
                </p>
              ) : null}
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <StatusChip variant={sv} />
              {invoice.expires_at && isUnpaid && (
                <ExpiryCountdown expiresAt={invoice.expires_at} />
              )}
            </div>
          </div>

          {/* Billed to / For */}
          {bd && (
            <div className="grid grid-cols-2 gap-4 rounded-xl border border-border bg-muted/20 p-4 text-sm">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Billed to</p>
                <p className="text-foreground">{bd.billed_to_label ?? 'Your account'}</p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">For</p>
                <p className="text-foreground">{bd.for_label ?? cfg.forLabel}</p>
              </div>
            </div>
          )}

          {/* Line items */}
          {bd && <InvoiceLineItems breakdown={bd} processingFeeMinor={invoiceTotals(invoice).feeMinor} />}
          <BookingNotes invoice={invoice} />
          {bd?.payout_plan ? (
            <section className="rounded-xl border border-border bg-muted/20 p-4 text-sm">
              <h3 className="font-bold text-foreground">{PAYOUT_PARTS_COPY.heading}</h3>
              <PlanSteps plan={bd.payout_plan} />
              <p className="mt-3 text-xs text-muted-foreground">{TWO_PART_COPY.onInvoice}</p>
            </section>
          ) : null}

          {/* Invoice / receipt meta */}
          <div className="space-y-1">
            {invoice.created_at && (
              <p className="text-xs text-muted-foreground">
                Invoice date: {new Date(invoice.created_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' })}
              </p>
            )}
            {isPaid && invoice.paid_at && (
              <p className="text-xs text-muted-foreground">
                Paid: {new Date(invoice.paid_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' })}
              </p>
            )}
            {isPaid && invoice.receipt_number && (
              <p className="text-xs text-muted-foreground">Receipt #{invoice.receipt_number}</p>
            )}
            {isPaid && invoice.invoice_number && (
              <p className="text-xs text-muted-foreground">Tax invoice #{invoice.invoice_number}</p>
            )}
          </div>
          {isPaid && invoice.receipt_number ? (
            <Button type="button" variant="secondary" className="min-h-11 w-full print:hidden" onClick={() => window.print()}>
              Print receipt
            </Button>
          ) : null}

          {/* Stale-processing banner */}
          {isStaleProcessing && (
            <div className="rounded-xl border border-warning/30 bg-warning/10 px-4 py-3">
              <p className="text-sm text-warning-foreground">
                Your last payment was not completed. You can pay again below.
              </p>
            </div>
          )}

          {/* Error */}
          {payError && (
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 space-y-2">
              <p className="text-sm text-destructive">{payError}</p>
              {(payErrorCode === 'payment_not_pending' || payErrorCode === 'flutterwave_error' || payErrorCode === 'unknown') && (
                <button
                  type="button"
                  className="text-xs text-destructive underline underline-offset-2"
                  onClick={() => { setPayError(null); setPayErrorCode(null); void handlePay(); }}
                >
                  Try again
                </button>
              )}
            </div>
          )}

          {/* Secondary actions */}
          <div className="flex flex-wrap gap-3 pt-1">
            {(isUnpaid || isFailed || isStaleProcessing) && (
              <button
                type="button"
                className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-40"
                onClick={() => void handleCancel()}
                disabled={cancelling}
              >
                {cancelling ? 'Cancelling…' : 'Cancel invoice'}
              </button>
            )}
            <button
              type="button"
              className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
              onClick={() => navigateStatic(isPaid ? `${homeOf(invoice)}invoices/` : homeOf(invoice))}
            >
              Back
            </button>
          </div>
        </div>

        {/* â"€â"€ Right: sticky pay / paid card â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€ */}
        <div className="mt-8 md:mt-0 md:sticky md:top-8 space-y-4">
          <div className="rounded-2xl border border-border bg-card p-6 shadow-sm space-y-5">
            {/* Total */}
            {bd && (
              <div className="text-center">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {isPaid ? 'Total paid' : 'Total due'}
                </p>
                <p className="mt-1 text-4xl font-extrabold text-foreground tabular-nums">
                  {naira(invoiceTotals(invoice).totalMinor)}
                </p>
              </div>
            )}

            {/* Pay button */}
            {(isUnpaid || isFailed || isStaleProcessing) && (
              <>
                <ProcessingFee processing={processing} group={methodGroup} onChange={setMethodGroup} />
                {invoice.dollar ? <DollarNote dollar={invoice.dollar} /> : null}
                <RefundRules target={{ paymentId: invoice.id }} />
                <Button
                  size="lg"
                  variant="primary"
                  disabled={paying}
                  onClick={() => void handlePay()}
                  className="w-full"
                >
                  {paying ? 'Opening checkout…' : invoice.dollar ? `Pay ${dollars(invoice.dollar.usd_cents)} securely` : bd ? `Pay ${naira(chargeMinor ?? bd.total_minor)} securely` : 'Pay securely'}
                </Button>
                <p className="text-center text-xs text-muted-foreground">Secured by Flutterwave</p>
              </>
            )}

            {isPaid && invoiceTotals(invoice).feeMinor > 0 && (
              <p className="text-center text-xs text-muted-foreground">
                Includes a {naira(invoiceTotals(invoice).feeMinor)} payment processing fee
              </p>
            )}

            {invoice.status === 'fee_shortfall' && (
              <FeeShortfall paymentId={invoice.id} />
            )}

            {isPaid && (
              <div className="space-y-3 text-center">
                <p className="text-sm text-muted-foreground">{cfg.receipt}</p>
                <Button size="md" variant="secondary" className="w-full" onClick={() => navigateStatic(homeOf(invoice))}>
                  {invoice.side === 'vendor' ? 'Back to my business' : 'Back to my requests'}
                </Button>
              </div>
            )}

            {isExpired && (
              <div className="text-center space-y-3">
                <p className="text-sm text-muted-foreground">This invoice has expired.</p>
                {renewError && <p className="text-sm text-destructive" role="alert">{renewError}</p>}
                {invoice.booking_id ? (
                  <Button size="md" className="w-full" disabled={renewing} onClick={() => void renewInvoice()}>
                    {renewing ? 'Making a new invoice…' : 'Get a fresh invoice'}
                  </Button>
                ) : (
                  <Button size="md" variant="secondary" className="w-full" onClick={() => navigateStatic(homeOf(invoice))}>
                    Go back and try again
                  </Button>
                )}
              </div>
            )}

            {isCancelled && (
              <p className="text-center text-sm text-muted-foreground">This invoice was cancelled.</p>
            )}

            {/* Microcopy */}
            {isUnpaid && bd && (
              <p className="text-center text-xs text-muted-foreground leading-relaxed">
                You&rsquo;re one step from {cfg.forLabel.toLowerCase().replace(/^[^—]*—\s*/,'')}.
              </p>
            )}
          </div>

          {/* Help */}
          <p className="text-center text-xs text-muted-foreground">
            Questions?{' '}
            <a href="/contact/" className="underline underline-offset-2 hover:text-foreground">
              Contact us
            </a>
          </p>
        </div>
      </div>
    </main>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={
      <main className="min-h-screen bg-background flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-4 border-primary border-t-transparent animate-spin" />
      </main>
    }>
      <CheckoutBody />
    </Suspense>
  );
}

