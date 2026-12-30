'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { authClient } from '../auth/supabase-auth';
import { initiatePaymentAttempt } from '../checkout-remote';
import type { MethodGroup } from './processing-fee';

export type PayFailure = { error: string; code: string };

/** Lets one run through at a time. A second tap in the same moment is dropped, before the screen has had time to grey the button. */
export function singleFlight(): { run: (work: () => Promise<boolean>) => Promise<void>; free: () => void } {
  let sending = false;
  return {
    /** work answers true when the page is on its way elsewhere: then nothing more is let through. */
    run: async (work) => {
      if (sending) return;
      sending = true;
      let leaving = false;
      try {
        leaving = await work();
      } finally {
        sending = leaving;
      }
    },
    free: () => {
      sending = false;
    },
  };
}

/**
 * The Pay button's one request, for the invoice page and the invoice step of the checkout sheet. It asks for the payment page
 * once, stays busy while the browser leaves, and is free again if the buyer comes back with the browser's Back button.
 */
export function usePayNow(paymentId: string | null) {
  const [paying, setPaying] = useState(false);
  const [failure, setFailure] = useState<PayFailure | null>(null);
  const flight = useRef<ReturnType<typeof singleFlight> | null>(null);
  flight.current ??= singleFlight();
  /** The payment still on the screen. A reply for one the buyer has closed is not followed. */
  const wanted = useRef(paymentId);
  useEffect(() => {
    wanted.current = paymentId;
    setFailure(null);
    setPaying(false);
    flight.current?.free();
    return () => {
      wanted.current = null;
    };
  }, [paymentId]);
  useEffect(() => {
    const back = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      flight.current?.free();
      setPaying(false);
    };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);

  const pay = useCallback(
    async (group: MethodGroup) => {
      if (!paymentId) return;
      await flight.current?.run(async () => {
        setFailure(null);
        const client = authClient();
        if (!client) {
          setFailure({ error: 'Please sign in to pay.', code: 'not_signed_in' });
          return false;
        }
        setPaying(true);
        const result = await initiatePaymentAttempt(client, paymentId, group);
        if (wanted.current !== paymentId) return false;
        if (result.ok) {
          window.location.assign(result.checkoutUrl);
          return true;
        }
        setPaying(false);
        setFailure({ error: result.error, code: result.code });
        return false;
      });
    },
    [paymentId],
  );
  return { paying, failure, pay, clearFailure: useCallback(() => setFailure(null), []) };
}
