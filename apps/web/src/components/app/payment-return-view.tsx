'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { sandboxCompleteRemotePayment } from '../../lib/app/buyer-remote';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { AppHeader } from './app-header';

export function PaymentReturnView({
  paymentId,
  bookingId,
}: {
  paymentId: string | null;
  bookingId: string | null;
}) {
  const [status, setStatus] = useState<'working' | 'paid' | 'pending' | 'failed'>('working');
  const [message, setMessage] = useState('Confirming your payment…');

  useEffect(() => {
    const client = authClient();
    if (!webSupabaseEnabled() || !client || !paymentId) {
      setStatus('pending');
      setMessage(
        bookingId
          ? 'Open invoices to check payment status. Booking advances only after verification.'
          : 'Missing payment reference. Start checkout again from your request.',
      );
      return;
    }

    let cancelled = false;
    void sandboxCompleteRemotePayment(client, paymentId).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setStatus('paid');
        setMessage('Payment confirmed. Your booking is paid.');
        return;
      }
      // Live Flutterwave return: webhook/verify may still be in flight.
      setStatus('pending');
      setMessage(
        `${result.error} If you paid on Flutterwave, wait a moment — we confirm from the server, not this page.`,
      );
    });

    return () => {
      cancelled = true;
    };
  }, [paymentId, bookingId]);

  return (
    <div className="p-4">
      <AppHeader title="Payment" subtitle="Server verification only" />
      <div className="mt-6 space-y-4 rounded-2xl border border-border bg-card p-5">
        <p className="text-base font-extrabold text-foreground">
          {status === 'paid'
            ? 'Paid'
            : status === 'working'
              ? 'Checking…'
              : status === 'failed'
                ? 'Could not confirm'
                : 'Pending confirmation'}
        </p>
        <p className="text-sm text-muted-foreground">{message}</p>
        <div className="flex flex-wrap gap-2">
          <Button href="/app/invoices/" className="min-h-11">
            View invoices
          </Button>
          <Button href="/app/" variant="secondary" className="min-h-11">
            Home
          </Button>
          {paymentId ? (
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              onClick={() => {
                const client = authClient();
                if (!client || !paymentId) return;
                setStatus('working');
                setMessage('Retrying verification…');
                void sandboxCompleteRemotePayment(client, paymentId).then((result) => {
                  if (result.ok) {
                    setStatus('paid');
                    setMessage('Payment confirmed. Your booking is paid.');
                  } else {
                    setStatus('pending');
                    setMessage(result.error);
                  }
                });
              }}
            >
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
