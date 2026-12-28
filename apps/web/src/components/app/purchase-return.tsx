'use client';

import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { formatNaira } from '@askalert/payments/browser';
import { authClient } from '../../lib/auth/supabase-auth';
import { loadPlanHub } from '../../lib/app/plan-hub';
import { pollRemotePaymentStatus } from '../../lib/app/buyer-remote';
import { getPaymentInvoice, invoiceTotals, reconcilePayment, type PaymentInvoice } from '../../lib/checkout-remote';
import { checkPurchase, purchaseBack, purchaseMode, type PurchaseState } from '../../lib/app/purchase-return';
import { navigateStatic } from '../../lib/app/static-nav';

const naira = (minor: number) => formatNaira({ amountKobo: minor, currency: 'NGN' });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });

export function PurchaseReturn({ invoice: first, txRef, urlStatus }: { invoice: PaymentInvoice; txRef: string; urlStatus: string }) {
  const [state, setState] = useState<PurchaseState | 'confirming'>(first.status === 'paid' ? 'received' : 'confirming');
  const [invoice, setInvoice] = useState(first);
  const [after, setAfter] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [paymentMode, setPaymentMode] = useState<string | null>(null);
  const mode = purchaseMode(invoice.purpose, paymentMode);
  const back = purchaseBack(invoice.purpose, mode);

  useEffect(() => {
    const client = authClient();
    if (!client || first.status === 'paid') return;
    let live = true;
    setState('confirming');
    void checkPurchase(
      {
        reconcile: async (id, hint) => ({ ok: (await reconcilePayment(client, id, hint)).ok }),
        poll: async (id) => {
          const r = await pollRemotePaymentStatus(client, id);
          return r.ok ? { ok: true as const, status: r.status } : { ok: false as const };
        },
        sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
      },
      { paymentId: first.id, txRef, urlStatus },
    ).then((next) => live && setState(next));
    return () => {
      live = false;
    };
  }, [first.id, first.status, txRef, urlStatus, attempt]);

  useEffect(() => {
    const client = authClient();
    if (!client) return;
    // The payer may read their own payment row.
    void (client as unknown as { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => PromiseLike<{ data: { meta?: { mode?: string } } | null }> } } } })
      .from('payments').select('meta').eq('id', first.id).maybeSingle()
      .then((r) => setPaymentMode(r.data?.meta?.mode ?? null));
  }, [first.id]);

  useEffect(() => {
    const client = authClient();
    if (state !== 'received' || !client) return;
    void getPaymentInvoice(client, first.id).then((r) => r.ok && setInvoice(r.invoice));
    void loadPlanHub(client, mode).then((hub) => {
      if (!hub) return;
      // A renewal waits behind the plan running now, so show the end of everything paid for.
      if (first.purpose === 'credit_topup') setAfter(`Your credit balance is now ${naira(hub.balance_minor)}.`);
      else if (hub.current.paid_until) setAfter(`Your plan runs until ${day(hub.current.paid_until)}.`);
    });
  }, [state, first.id, first.purpose, mode]);

  const receipt = `/checkout/?id=${encodeURIComponent(invoice.id)}`;
  const heading = {
    confirming: 'Confirming your payment',
    received: 'Payment received',
    slow: 'Still confirming',
    failed: 'Payment failed',
    cancelled: 'Payment cancelled',
  }[state];

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-sm space-y-4 text-center" role="status" aria-live="polite">
        {state === 'confirming' ? <div className="inline-block size-10 animate-spin rounded-full border-4 border-primary border-t-transparent" aria-hidden /> : null}
        <h1 className="text-xl font-extrabold text-foreground">{heading}</h1>
        {state === 'received' ? (
          <>
            <p className="text-sm text-muted-foreground">{invoice.breakdown?.for_label ?? 'Your purchase'}</p>
            <p className="text-2xl font-extrabold tabular-nums text-foreground">{naira(invoiceTotals(invoice).totalMinor)}</p>
            {after ? <p className="text-sm text-foreground">{after}</p> : null}
            <p className="text-sm">
              <a className="inline-flex min-h-11 items-center font-semibold text-orange-text underline" href={receipt}>View receipt</a>
            </p>
            <p className="text-xs text-muted-foreground">Did not get what you paid for? Open the receipt and contact support with its payment reference{invoice.pay_number ? ` ${invoice.pay_number}` : ''}.</p>
          </>
        ) : null}
        {state === 'slow' ? <p className="text-sm text-muted-foreground">Still confirming; your balance will update shortly.</p> : null}
        {state === 'failed' ? <p className="text-sm text-muted-foreground">The payment did not go through, and nothing was added.</p> : null}
        {state === 'cancelled' ? <p className="text-sm text-muted-foreground">You cancelled the payment, and nothing was added.</p> : null}
        <div className="flex flex-col gap-2">
          {state === 'failed' || state === 'cancelled' ? (
            <Button size="lg" variant="primary" className="w-full" onClick={() => navigateStatic(receipt)}>Try again</Button>
          ) : null}
          {state === 'slow' ? (
            <Button size="lg" variant="primary" className="w-full" onClick={() => setAttempt((n) => n + 1)}>Check again</Button>
          ) : null}
          {state !== 'confirming' ? (
            <Button size="md" variant="secondary" className="w-full" onClick={() => navigateStatic(back.href)}>{back.label}</Button>
          ) : null}
        </div>
      </div>
    </main>
  );
}
