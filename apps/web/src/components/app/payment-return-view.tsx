'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { pollRemotePaymentStatus } from '../../lib/app/buyer-remote';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { AppHeader } from './app-header';

const POLL_INTERVAL_MS = 3000;
const MAX_POLLS = 30;

export function PaymentReturnView({
  paymentId,
  bookingId,
}: {
  paymentId: string | null;
  bookingId: string | null;
}) {
  const [status, setStatus] = useState<'working' | 'paid' | 'pending' | 'failed'>('working');
  const [message, setMessage] = useState('Confirming your payment…');
  const [purpose, setPurpose] = useState<string | null>(null);

  const pollStatus = useCallback(
    async (manual = false) => {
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
      if (manual) {
        setStatus('working');
        setMessage('Checking payment…');
      }

      let polls = 0;
      let cancelled = false;

      const tick = async () => {
        if (cancelled) return;
        const result = await pollRemotePaymentStatus(client, paymentId);
        if (cancelled) return;
        if (!result.ok) {
          setStatus('pending');
          setMessage('Could not reach the server. Try again in a moment.');
          return;
        }
        const s = result.status.status;
        if (s === 'paid') {
          setPurpose(result.status.purpose ?? null);
          setStatus('paid');
          const p = result.status.purpose ?? '';
          setMessage(
            p === 'inspection_fee'
              ? 'Visit fee confirmed. Your check-in code is ready.'
              : p === 'job_balance'
                ? 'Job balance confirmed. The job can now proceed.'
                : 'Payment confirmed. Your booking is paid.',
          );
          return;
        }
        if (s === 'failed' || s === 'refunded') {
          setStatus('failed');
          setMessage(result.status.failed_reason ?? 'Payment did not go through. Try again from your request.');
          return;
        }
        // pending or initiated — keep polling
        polls += 1;
        if (polls >= MAX_POLLS) {
          setStatus('pending');
          setMessage('Still waiting for confirmation from Flutterwave. Check invoices in a moment.');
          return;
        }
        window.setTimeout(() => void tick(), POLL_INTERVAL_MS);
      };

      void tick();
      return () => {
        cancelled = true;
      };
    },
    [paymentId, bookingId],
  );

  useEffect(() => {
    void pollStatus(false);
  }, [pollStatus]);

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
                ? 'Payment failed'
                : 'Pending confirmation'}
        </p>
        <p className="text-sm text-muted-foreground">{message}</p>
        <div className="flex flex-wrap gap-2">
          {(purpose === 'inspection_fee' || purpose === 'job_balance') ? (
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
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              onClick={() => void pollStatus(true)}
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
