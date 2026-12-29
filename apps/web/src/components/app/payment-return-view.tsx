'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { pollRemotePaymentStatus } from '../../lib/app/buyer-remote';
import { checkPaymentReturn, type ReturnState } from '../../lib/app/payment-return-check';
import { reconcilePayment } from '../../lib/checkout-remote';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { AppHeader } from './app-header';
import { isPurchase } from '../../lib/app/purchase-return';

/**
 * Where Flutterwave sends a buyer whose payment has no invoice page (older payments).
 * paymentId and txRef come from the address and are only hints: the server is asked about the payment
 * id for the signed-in buyer, and the page shows what the server's row says. The ?status= word in the
 * address is not read at all.
 */
export function PaymentReturnView({
  paymentId,
  bookingId,
  txRef = null,
}: {
  paymentId: string | null;
  bookingId: string | null;
  txRef?: string | null;
}) {
  const [state, setState] = useState<ReturnState>({
    status: 'working',
    message: 'Confirming your payment…',
    purpose: null,
  });
  const runId = useRef(0);

  const run = useCallback(
    async (manual: boolean) => {
      const client = authClient();
      if (!webSupabaseEnabled() || !client || !paymentId) {
        setState({
          status: 'pending',
          purpose: null,
          message: bookingId
            ? 'Open invoices to check payment status. Booking advances only after verification.'
            : 'Missing payment reference. Start checkout again from your request.',
        });
        return;
      }
      runId.current += 1;
      const mine = runId.current;
      if (manual) setState({ status: 'working', message: 'Checking payment…', purpose: null });
      const final = await checkPaymentReturn(
        {
          reconcile: async (id, hint) => {
            const r = await reconcilePayment(client, id, hint);
            return { ok: r.ok };
          },
          poll: async (id) => {
            const r = await pollRemotePaymentStatus(client, id);
            return r.ok ? { ok: true as const, status: r.status } : { ok: false as const };
          },
          sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
          onState: (s) => {
            if (runId.current === mine) setState(s);
          },
        },
        { paymentId, txRefHint: txRef },
      );
      if (runId.current !== mine) return;
      // Credit and plan purchases have their own return screen.
      if (isPurchase(final.purpose)) {
        window.location.replace(`/checkout/?id=${encodeURIComponent(paymentId)}&status=completed`);
        return;
      }
      setState(final);
    },
    [paymentId, bookingId, txRef],
  );

  useEffect(() => {
    void run(false);
    return () => {
      runId.current += 1;
    };
  }, [run]);

  const { status, message, purpose } = state;
  return (
    <div className="py-4">
      <AppHeader title="Payment" subtitle="Checked on our server" />
      <div className="mt-6 space-y-4 rounded-2xl border border-border bg-card p-5">
        <p className="text-base font-extrabold text-foreground">
          {status === 'paid'
            ? 'Paid'
            : status === 'working'
              ? 'Checking…'
              : status === 'failed'
                ? 'Payment failed'
                : 'Pending confirmation'}
        </p>
        <p className="text-sm text-muted-foreground">{message}</p>
        <div className="flex flex-wrap gap-2">
          {purpose === 'inspection_fee' || purpose === 'job_balance' || purpose === 'inspection_balance' ? (
            <Button href="/app/requests/" className="min-h-11">
              Back to requests
            </Button>
          ) : (
            <Button href="/app/invoices/" className="min-h-11">
              View invoices
            </Button>
          )}
          <Button href="/app/" variant="secondary" className="min-h-11">
            Home
          </Button>
          {paymentId ? (
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => void run(true)}>
              Retry
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">
          Refreshing never double-charges. Need help?{' '}
          <Link href="/app/help/" className="font-semibold underline">
            Help
          </Link>
        </p>
      </div>
    </div>
  );
}
