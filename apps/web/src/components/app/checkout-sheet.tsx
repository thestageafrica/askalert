'use client';

import { CheckoutFlow, type CheckoutStart } from './checkout-flow';
import { showInstallPromptAfterBooking } from '../pwa/install-prompt';
import { checkoutRemoteBuyerQuote } from '../../lib/app/buyer-remote';
import { useMockStore } from '../../lib/app/mock-store';
import { authClient } from '../../lib/auth/supabase-auth';
import { navigateStatic, requestDoneHref } from '../../lib/app/static-nav';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import type { AppRequest, Quote } from '../../lib/app/types';
import { NO_PAYMENT_FAILURE, describeCheckoutFailure } from '../../lib/app/checkout-start';

/** Booking a quote: the checkout sheet, starting from the quote's price. */
export function CheckoutSheet({
  open,
  onOpenChange,
  request,
  quote,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: AppRequest;
  quote: Quote | null;
}) {
  const { markBooked, refreshRequests } = useMockStore();
  if (!quote) {
    return null;
  }

  const start = async (startPct: number): Promise<CheckoutStart> => {
    if (webSupabaseEnabled()) {
      const client = authClient();
      // No session: say so and lead to sign-in instead of the generic message.
      if (!client) return { ok: false, failure: describeCheckoutFailure('not_signed_in') };
      // Asking again for the same quote is safe: the server finds the booking and its open invoice, or makes one for the new choice.
      const result = await checkoutRemoteBuyerQuote(client, quote.id, startPct);
      if (!result.ok) return { ok: false, failure: result.failure };
      void refreshRequests();
      // Booked but no payment came back: never pretend it worked. Offer Continue payment (safe to repeat).
      return result.paymentId ? { ok: true, paymentId: result.paymentId } : { ok: false, failure: NO_PAYMENT_FAILURE };
    }
    await new Promise((resolve) => window.setTimeout(resolve, 400));
    markBooked(request.id, quote);
    onOpenChange(false);
    showInstallPromptAfterBooking();
    navigateStatic(requestDoneHref(request.id, quote.id));
    return { ok: true, paymentId: null };
  };

  return (
    <CheckoutFlow
      target={open ? { quoteId: quote.id } : null}
      onClose={() => onOpenChange(false)}
      heading={quote.vendorAlias}
      subheading={request.title}
      fallbackMinor={quote.priceMinor}
      start={start}
      onOpenRequest={() => {
        onOpenChange(false);
        navigateStatic(requestDoneHref(request.id, quote.id));
      }}
    />
  );
}
