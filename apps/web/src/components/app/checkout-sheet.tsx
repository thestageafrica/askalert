'use client';

import { useMemo, useState } from 'react';
import { buildDirectSplitCheckout, createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, Sheet } from '@askalert/ui';
import { showInstallPromptAfterBooking } from '../pwa/install-prompt';
import { checkoutRemoteBuyerQuote, initiateRemotePayment } from '../../lib/app/buyer-remote';
import { useMockStore } from '../../lib/app/mock-store';
import { authClient } from '../../lib/auth/supabase-auth';
import { navigateStatic, requestDoneHref } from '../../lib/app/static-nav';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import type { AppRequest, Quote } from '../../lib/app/types';

const COMMISSION_PCT = 10;
const PROCESSING_FEE_MINOR = 0;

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

  const splitPreview = useMemo(() => {
    if (!quote) return null;
    try {
      return buildDirectSplitCheckout({
        totalMinor: quote.priceMinor,
        currency: 'NGN',
        commissionPct: COMMISSION_PCT,
        processingFeeMinor: PROCESSING_FEE_MINOR,
        feeBearer: 'platform',
        vendorSubaccountId: 'RS_sandbox_preview',
        txRef: `preview_${quote.id}`,
        redirectUrl: 'https://askalert.ng/app/payment/return/',
        customer: { email: 'buyer@askalert.ng', name: 'Buyer' },
      });
    } catch {
      return null;
    }
  }, [quote]);

  if (!quote || !splitPreview) {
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
      let checkoutUrl = result.checkoutUrl;
      if (!checkoutUrl && result.paymentId) {
        const initResult = await initiateRemotePayment(client, result.paymentId);
        if (!initResult.ok) {
          setPaying(false);
          if (initResult.code === 'not_signed_in') {
            const returnTo = encodeURIComponent(window.location.pathname + window.location.search);
            navigateStatic(`/auth/sign-in/?returnTo=${returnTo}`);
            return;
          }
          setError(initResult.error);
          return;
        }
        checkoutUrl = initResult.checkoutUrl;
      }
      await refreshRequests();
      onOpenChange(false);
      setPaying(false);
      showInstallPromptAfterBooking();
      if (checkoutUrl) {
        window.location.assign(checkoutUrl);
        return;
      }
      navigateStatic(
        `/app/payment/return/?payment=${encodeURIComponent(result.paymentId ?? '')}&booking=${encodeURIComponent(result.bookingId ?? '')}`,
      );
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
    <Sheet open={open} onOpenChange={onOpenChange} title="Checkout" className="sm:max-w-3xl">
      <div className="mx-auto w-full max-w-3xl space-y-5 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0">
        <div className="space-y-5">
          <div className="rounded-2xl bg-navy-950 p-4 text-surface lg:p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-orange-400">
              {quote.vendorAlias}
            </p>
            <p className="mt-1 text-2xl font-extrabold tracking-tight">
              {formatNaira(createMoney(quote.priceMinor))}
            </p>
            <p className="mt-1 text-sm text-surface/70">{request.title}</p>
          </div>

          <p className="inline-flex rounded-full bg-orange-500 px-3 py-1 text-xs font-extrabold text-navy-950">
            DIRECT_SPLIT · Flutterwave sandbox
          </p>

          <div className="rounded-2xl border border-border bg-card p-4 text-sm">
            <p className="font-bold text-foreground">How payment works</p>
            <p className="mt-2 text-muted-foreground">
              You pay the full amount now. AskAlert keeps the commission and the vendor receives
              their share through Flutterwave. The booking only moves forward after server
              verification.
            </p>
          </div>

          {error ? (
            <p className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-foreground">
              {error}
            </p>
          ) : null}
        </div>

        <div className="space-y-4 rounded-2xl border border-border bg-card p-4 lg:p-5">
          <h3 className="text-sm font-bold text-foreground">Breakdown</h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Total</dt>
              <dd className="font-semibold">
                {formatNaira(createMoney(splitPreview.totalMinor))}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">AskAlert commission</dt>
              <dd className="font-semibold">
                {formatNaira(createMoney(splitPreview.commissionMinor))}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Vendor share</dt>
              <dd className="font-semibold">
                {formatNaira(createMoney(splitPreview.vendorShareMinor))}
              </dd>
            </div>
          </dl>
          <Button className="mt-4 w-full min-h-11" loading={paying} onClick={() => void onConfirm()}>
            {paying ? 'Starting payment…' : 'Pay with Flutterwave'}
          </Button>
          <p className="text-xs text-muted-foreground">
            Refreshing the page will not charge you twice. Pending payments can be retried.
          </p>
        </div>
      </div>
    </Sheet>
  );
}
