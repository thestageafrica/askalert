'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, Skeleton, cn } from '@askalert/ui';
import { formatNaira, getPurposeConfig } from '@askalert/payments/browser';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { navigateStatic } from '../../lib/app/static-nav';
import {
  cancelPaymentInvoice,
  getPaymentInvoice,
  initiatePaymentAttempt,
  verifyPaymentAttempt,
  type BreakdownSnapshot,
  type PaymentInvoice,
} from '../../lib/checkout-remote';

// â”€â”€ Helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function naira(minor: number): string {
  return formatNaira({ amountKobo: minor, currency: 'NGN' });
}

type StatusVariant = 'unpaid' | 'processing' | 'paid' | 'failed' | 'expired' | 'cancelled';

function statusVariant(status: string): StatusVariant {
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

// â”€â”€ Status chip â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function StatusChip({ variant }: { variant: StatusVariant }) {
  const cls: Record<StatusVariant, string> = {
    unpaid:     'bg-warning/15 text-warning-foreground border-warning/30',
    processing: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20 animate-pulse',
    paid:       'bg-green-500/15 text-green-700 dark:text-green-400 border-green-500/30',
    failed:     'bg-destructive/10 text-destructive border-destructive/30',
    expired:    'bg-muted text-muted-foreground border-border',
    cancelled:  'bg-muted text-muted-foreground border-border',
  };
  const labels: Record<StatusVariant, string> = {
    unpaid: 'Unpaid', processing: 'Processing…', paid: 'Paid',
    failed: 'Failed', expired: 'Expired', cancelled: 'Cancelled',
  };
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold', cls[variant])}>
      {labels[variant]}
    </span>
  );
}

// â”€â”€ Line items table â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function LineItems({ breakdown }: { breakdown: BreakdownSnapshot }) {
  const { line_items, vat_enabled, vat_pct, vat_inclusive, vat_minor, staged_fee_minor, total_minor } = breakdown;
  return (
    <div className="rounded-xl border border-border overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-muted/40">
            <th className="px-4 py-2.5 text-left font-semibold text-muted-foreground text-xs uppercase tracking-wide">Item</th>
            <th className="px-4 py-2.5 text-right font-semibold text-muted-foreground text-xs uppercase tracking-wide">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {line_items.map((item, i) => (
            <tr key={i}>
              <td className="px-4 py-3 text-foreground">{item.label}</td>
              <td className="px-4 py-3 text-right tabular-nums text-foreground">{naira(item.total_minor)}</td>
            </tr>
          ))}
          {/* Staged fee */}
          {staged_fee_minor > 0 && (
            <tr>
              <td className="px-4 py-3 text-muted-foreground">Staged payment fee</td>
              <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">{naira(staged_fee_minor)}</td>
            </tr>
          )}
        </tbody>
        <tfoot className="border-t border-border bg-muted/20">
          {/* VAT line */}
          {vat_enabled && vat_minor > 0 && (
            <tr>
              <td className="px-4 py-2 text-muted-foreground text-xs">
                VAT ({vat_pct}%{vat_inclusive ? ' — included' : ' — added'})
              </td>
              <td className="px-4 py-2 text-right tabular-nums text-muted-foreground text-xs">{naira(vat_minor)}</td>
            </tr>
          )}
          <tr className="border-t border-border">
            <td className="px-4 py-3 font-extrabold text-foreground">Total due</td>
            <td className="px-4 py-3 text-right tabular-nums font-extrabold text-foreground text-base">{naira(total_minor)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// â”€â”€ Success animation â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function PaidState({ invoice }: { invoice: PaymentInvoice }) {
  const bd = invoice.breakdown;
  const cfg = getPurposeConfig(invoice.purpose);
  return (
    <div className="flex flex-col items-center gap-5 py-10 text-center">
      <span
        role="img"
        aria-label="Payment confirmed"
        className="text-5xl animate-[bounce_0.6s_ease-out_1]"
      >
        ✅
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
        <p className="text-2xl font-extrabold text-foreground tabular-nums">{naira(bd.total_minor)}</p>
      )}
      <Button size="lg" variant="primary" onClick={() => navigateStatic('/app/')}>
        Back to my requests
      </Button>
    </div>
  );
}

// â”€â”€ Main page â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function CheckoutBody() {
  const searchParams = useSearchParams();
  const paymentId = searchParams.get('id') ?? '';
  const urlStatus  = searchParams.get('status') ?? '';   // from Flutterwave redirect
  const urlTxRef   = searchParams.get('tx_ref') ?? '';   // used for server-side verify

  const [invoice, setInvoice]       = useState<PaymentInvoice | null>(null);
  const [loading, setLoading]       = useState(true);
  const [paying, setPaying]         = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [loadError, setLoadError]   = useState<string | null>(null);
  const [payError, setPayError]         = useState<string | null>(null);
  const [payErrorCode, setPayErrorCode] = useState<string | null>(null);
  const [confirming, setConfirming]     = useState(false);
  const [slowPoll, setSlowPoll]         = useState(false);
  const pollRef    = useRef<ReturnType<typeof setInterval> | null>(null);
  const slowRef    = useRef<ReturnType<typeof setTimeout>  | null>(null);

  const stopPoll = () => {
    if (pollRef.current)  { clearInterval(pollRef.current);  pollRef.current  = null; }
    if (slowRef.current)  { clearTimeout(slowRef.current);   slowRef.current  = null; }
  };

  const loadInvoice = async (quiet = false) => {
    if (!quiet) setLoading(true);
    const client = authClient();
    if (!webSupabaseEnabled() || !client) {
      setLoadError('Please sign in to view this invoice.');
      setLoading(false);
      return null;
    }
    const result = await getPaymentInvoice(client, paymentId);
    if (!quiet) setLoading(false);
    if (!result.ok) {
      if (result.code === 'not_signed_in') navigateStatic('/auth/sign-in/?returnTo=' + encodeURIComponent('/checkout/?id=' + paymentId));
      setLoadError(result.error);
      return null;
    }
    setInvoice(result.invoice);
    return result.invoice;
  };

  // Initial load
  useEffect(() => {
    if (!paymentId) { setLoading(false); setLoadError('No invoice ID.'); return; }
    void loadInvoice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentId]);

  // After Flutterwave redirect: immediately verify server-side, then poll with backoff.
  // Never trust the URL status parameter — always confirm from the server.
  useEffect(() => {
    if (!urlStatus || !invoice) return;
    if (invoice.status === 'paid' || invoice.status === 'failed') return;
    if (urlStatus !== 'successful' && urlStatus !== 'completed' && urlStatus !== 'cancelled') return;

    setConfirming(true);

    const BACKOFF_MS = [2_000, 4_000, 8_000, 15_000, 30_000];
    let backoffIdx  = 0;
    const deadline  = Date.now() + 120_000; // 2 minutes total

    const doPoll = async () => {
      const updated = await loadInvoice(true);
      if (updated && (updated.status === 'paid' || updated.status === 'failed' || updated.status === 'cancelled')) {
        setConfirming(false);
        setSlowPoll(false);
        stopPoll();
        return;
      }
      if (Date.now() >= deadline) {
        setSlowPoll(true);
        stopPoll();
        return;
      }
      const delay = BACKOFF_MS[Math.min(backoffIdx++, BACKOFF_MS.length - 1)];
      pollRef.current = setTimeout(doPoll, delay) as unknown as ReturnType<typeof setInterval>;
    };

    // Immediately trigger server-side verification (don't wait for webhook)
    const client = authClient();
    if (client && urlStatus !== 'cancelled') {
      void verifyPaymentAttempt(client, paymentId, urlTxRef).then((res) => {
        if (res.ok && res.status === 'paid') {
          // Verification confirmed paid — reload once to show Paid state
          void loadInvoice(true).then(() => {
            setConfirming(false);
            setSlowPoll(false);
          });
        } else {
          // Not paid yet or verify failed — start backoff poll
          pollRef.current = setTimeout(doPoll, 2_000) as unknown as ReturnType<typeof setInterval>;
        }
      });
    } else {
      pollRef.current = setTimeout(doPoll, 2_000) as unknown as ReturnType<typeof setInterval>;
    }

    slowRef.current = setTimeout(() => { setSlowPoll(true); stopPoll(); }, 90_000);

    return stopPoll;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlStatus, invoice?.id]);

  // Auto-poll while in processing state (page loaded after redirect, no urlStatus).
  // Uses backoff; stops after 2 minutes and shows "still checking".
  useEffect(() => {
    if (invoice?.status !== 'processing') return;
    if (urlStatus) return; // redirect effect already handled this

    const BACKOFF_MS = [3_000, 6_000, 12_000, 20_000, 30_000];
    let backoffIdx  = 0;
    const deadline  = Date.now() + 120_000;

    const doPoll = async () => {
      const updated = await loadInvoice(true);
      if (updated && updated.status !== 'processing') {
        stopPoll();
        setConfirming(false);
        setSlowPoll(false);
        return;
      }
      if (Date.now() >= deadline) {
        setSlowPoll(true);
        stopPoll();
        return;
      }
      const delay = BACKOFF_MS[Math.min(backoffIdx++, BACKOFF_MS.length - 1)];
      pollRef.current = setTimeout(doPoll, delay) as unknown as ReturnType<typeof setInterval>;
    };

    pollRef.current = setTimeout(doPoll, BACKOFF_MS[0]) as unknown as ReturnType<typeof setInterval>;
    slowRef.current = setTimeout(() => { setSlowPoll(true); stopPoll(); }, 90_000);
    return stopPoll;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoice?.status, urlStatus]);

  const handlePay = async () => {
    setPayError(null);
    setPayErrorCode(null);
    setPaying(true);
    const client = authClient();
    if (!client) { setPayError('Please sign in to pay.'); setPaying(false); return; }
    const result = await initiatePaymentAttempt(client, paymentId);
    setPaying(false);
    if (!result.ok) {
      if (result.code === 'not_signed_in') {
        navigateStatic('/auth/sign-in/?returnTo=' + encodeURIComponent('/checkout/?id=' + paymentId));
        return;
      }
      setPayError(result.error);
      setPayErrorCode(result.code);
      return;
    }
    window.location.assign(result.checkoutUrl);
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

  // â”€â”€ Render: loading â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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

  // â”€â”€ Render: not found / error â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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

  const bd  = invoice.breakdown;
  const cfg = getPurposeConfig(invoice.purpose);
  const sv  = statusVariant(invoice.status);
  const isUnpaid     = sv === 'unpaid';
  const isPaid       = sv === 'paid';
  const isProcessing = sv === 'processing' || confirming;
  const isExpired    = sv === 'expired';
  const isCancelled  = sv === 'cancelled';
  const isFailed     = sv === 'failed';

  // â”€â”€ Render: paid â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  if (isPaid) {
    return (
      <main className="min-h-screen bg-background px-4 py-8 md:px-8">
        <div className="mx-auto max-w-2xl">
          <div className="mb-8 flex justify-center">
            <img src="/brand/AskAlert%20-Logo-1.png" alt="AskAlert" className="h-8 w-auto dark:brightness-200" />
          </div>
          <PaidState invoice={invoice} />
        </div>
      </main>
    );
  }

  // â”€â”€ Render: processing / confirming â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  if (isProcessing) {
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
                    if (client && urlTxRef) {
                      void verifyPaymentAttempt(client, paymentId, urlTxRef).then(async (res) => {
                        if (res.ok && res.status === 'paid') {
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

  // â”€â”€ Render: invoice â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  return (
    <main className="min-h-screen bg-background">
      {/* Mobile: single column; Desktop: two-column */}
      <div className="mx-auto max-w-5xl px-4 py-8 md:px-8 md:py-12
                      md:grid md:grid-cols-[1fr_320px] md:gap-8 md:items-start">

        {/* â”€â”€ Left: invoice details â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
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
          {bd && <LineItems breakdown={bd} />}

          {/* Invoice date */}
          {invoice.created_at && (
            <p className="text-xs text-muted-foreground">
              Invoice date: {new Date(invoice.created_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' })}
            </p>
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
            {(isUnpaid || isFailed) && (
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
              onClick={() => navigateStatic('/app/')}
            >
              Back
            </button>
          </div>
        </div>

        {/* â”€â”€ Right: sticky pay card â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
        <div className="mt-8 md:mt-0 md:sticky md:top-8 space-y-4">
          <div className="rounded-2xl border border-border bg-card p-6 shadow-sm space-y-5">
            {/* Total */}
            {bd && (
              <div className="text-center">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Total due</p>
                <p className="mt-1 text-4xl font-extrabold text-foreground tabular-nums">
                  {naira(bd.total_minor)}
                </p>
              </div>
            )}

            {/* Pay button */}
            {(isUnpaid || isFailed) && (
              <>
                <Button
                  size="lg"
                  variant="primary"
                  disabled={paying}
                  onClick={() => void handlePay()}
                  className="w-full"
                >
                  {paying ? 'Opening checkout…' : bd ? `Pay ${naira(bd.total_minor)} securely` : 'Pay securely'}
                </Button>
                <p className="text-center text-xs text-muted-foreground">
                  Secured by Flutterwave · Card, bank transfer, USSD
                </p>
              </>
            )}

            {isExpired && (
              <div className="text-center space-y-3">
                <p className="text-sm text-muted-foreground">This invoice has expired.</p>
                <Button size="md" variant="secondary" className="w-full" onClick={() => navigateStatic('/app/')}>
                  Go back and try again
                </Button>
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

