'use client';

import { useState } from 'react';
import { PaymentPullUp } from './payment-pull-up';
import { usePaymentSandbox } from '../../lib/app/payment-mode';
import { showInstallPromptAfterBooking } from '../pwa/install-prompt';
import { checkoutRemoteBuyerQuote } from '../../lib/app/buyer-remote';
import { useMockStore } from '../../lib/app/mock-store';
import { authClient } from '../../lib/auth/supabase-auth';
import { navigateStatic, requestDoneHref } from '../../lib/app/static-nav';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import type { AppRequest, Quote } from '../../lib/app/types';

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
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sandbox = usePaymentSandbox();

  if (!quote) {
    return null;
  }

  const onConfirm = async () => {
    setPaying(true);
    setError(null);
    const client = authClient();
    if (webSupabaseEnabled() && client) {
      const result = await checkoutRemoteBuyerQuote(client, quote.id);
      if (!result.ok) {
        setPaying(false);
        setError(result.error);
        return;
      }
      await refreshRequests();
      onOpenChange(false);
      setPaying(false);
      showInstallPromptAfterBooking();
      // P129D: navigate to invoice checkout page; never redirect directly to Flutterwave from buttons
      if (result.paymentId) {
        navigateStatic(`/checkout/?id=${encodeURIComponent(result.paymentId)}`);
        return;
      }
      navigateStatic(requestDoneHref(request.id, quote.id));
      return;
    }

    await new Promise((resolve) => window.setTimeout(resolve, 400));
    markBooked(request.id, quote);
    onOpenChange(false);
    setPaying(false);
    showInstallPromptAfterBooking();
    navigateStatic(requestDoneHref(request.id, quote.id));
  };

  return (
    <PaymentPullUp
      open={open}
      onOpenChange={onOpenChange}
      heading={quote.vendorAlias}
      subheading={request.title}
      amountMinor={quote.priceMinor}
      sandbox={sandbox}
      busy={paying}
      error={error}
      confirmLabel="Pay with Flutterwave"
      onConfirm={() => void onConfirm()}
    />
  );
}
