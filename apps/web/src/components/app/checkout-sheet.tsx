'use client';

import { useCallback, useEffect, useState } from 'react';
import { PaymentPullUp } from './payment-pull-up';
import { RefundRules } from './refund-rules';
import { PlanAgreement } from '../booking/payout-parts';
import { fetchPaymentCheck, type PaymentCheck } from '../../lib/app/payout-parts';
import { usePaymentSandbox } from '../../lib/app/payment-mode';
import { showInstallPromptAfterBooking } from '../pwa/install-prompt';
import { checkoutRemoteBuyerQuote } from '../../lib/app/buyer-remote';
import { useMockStore } from '../../lib/app/mock-store';
import { authClient } from '../../lib/auth/supabase-auth';
import { navigateStatic, requestDoneHref } from '../../lib/app/static-nav';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import type { AppRequest, Quote } from '../../lib/app/types';
import { NO_PAYMENT_FAILURE, describeCheckoutFailure, type CheckoutFailure } from '../../lib/app/checkout-start';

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
  const [failure, setFailure] = useState<CheckoutFailure | null>(null);
  const sandbox = usePaymentSandbox();
  const [check, setCheck] = useState<PaymentCheck | null>(null);
  const [agreed, setAgreed] = useState(false);
  const quoteId = open ? quote?.id : undefined;
  const loadCheck = useCallback(async () => {
    const client = authClient();
    setAgreed(false);
    setCheck(client && webSupabaseEnabled() && quoteId ? await fetchPaymentCheck(client, { quoteId }) : null);
  }, [quoteId]);
  useEffect(() => {
    void loadCheck();
  }, [loadCheck]);

  if (!quote) {
    return null;
  }

  const onConfirm = async () => {
    setPaying(true);
    setFailure(null);
    const client = authClient();
    if (webSupabaseEnabled() && !client) {
      // No session: say so and lead to sign-in instead of the generic message.
      setPaying(false);
      setFailure(describeCheckoutFailure('not_signed_in'));
      return;
    }
    if (webSupabaseEnabled() && client) {
      const result = await checkoutRemoteBuyerQuote(client, quote.id, check?.plan?.key ?? null);
      if (!result.ok) {
        setPaying(false);
        setFailure(result.failure);
        if (result.failure.code.startsWith('plan_')) await loadCheck();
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
      // Booked but no payment came back: never pretend it worked. Offer Continue payment (safe to repeat).
      setPaying(false);
      onOpenChange(true);
      setFailure(NO_PAYMENT_FAILURE);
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
      amountMinor={check?.total_minor ?? quote.priceMinor}
      check={check}
      disabled={Boolean(check?.plan) && !agreed && (failure === null || failure.action === 'continue')}
      sandbox={sandbox}
      busy={paying}
      error={failure?.text ?? null}
      confirmLabel={failure?.action === 'continue' ? 'Continue payment' : failure?.action === 'sign_in' ? 'Sign in' : failure?.action === 'open_request' ? 'Open request' : 'Continue to invoice'}
      onConfirm={() => {
        if (failure?.action === 'sign_in') {
          navigateStatic('/auth/sign-in/');
          return;
        }
        if (failure?.action === 'open_request') {
          onOpenChange(false);
          navigateStatic(requestDoneHref(request.id, quote.id));
          return;
        }
        void onConfirm();
      }}
    >
      {check?.plan ? <PlanAgreement plan={check.plan} agreed={agreed} onAgree={setAgreed} /> : null}
      <p className="text-xs text-muted-foreground">
        {check
          ? 'The processing fee is for a Nigerian card or a transfer. Another way of paying can cost a little more, and you see it on the invoice before you pay.'
          : 'A payment processing fee, charged by our payment provider, is added at checkout and shown before you pay.'}
      </p>
      <RefundRules target={open ? { quoteId: quote.id } : null} />
    </PaymentPullUp>
  );
}
