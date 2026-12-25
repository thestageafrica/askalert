'use client';

import { useEffect, useState } from 'react';
import { authClient } from '../../lib/auth/supabase-auth';
import { getPaymentInvoice, type PaymentInvoice } from '../../lib/checkout-remote';
import { checkoutHref } from '../../lib/app/pull-up';
import { usePaymentSandbox } from '../../lib/app/payment-mode';
import { navigateStatic } from '../../lib/app/static-nav';
import { PaymentPullUp } from './payment-pull-up';
import { RefundRules } from './refund-rules';
import { ProcessingFee } from './processing-fee';
import { useProcessing } from '../../lib/app/processing-fee';

/**
 * The pull-up for a payment that already exists (a booking stage, an inspection fee, a job balance,
 * extra work). It reads the invoice for the amount and names, then leads to /checkout/?id=.
 */
export function InvoicePullUp({
  paymentId,
  onClose,
}: {
  paymentId: string | null;
  onClose: () => void;
}) {
  const sandbox = usePaymentSandbox();
  const processing = useProcessing(paymentId);
  const [invoice, setInvoice] = useState<PaymentInvoice | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setInvoice(null);
    setError(null);
    const client = authClient();
    if (!paymentId || !client) return;
    let live = true;
    void getPaymentInvoice(client, paymentId).then((r) => {
      if (!live) return;
      if (r.ok) setInvoice(r.invoice);
      else setError('Could not load this payment. You can still open the invoice.');
    });
    return () => {
      live = false;
    };
  }, [paymentId]);

  return (
    <PaymentPullUp
      open={paymentId != null}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      heading={invoice?.breakdown?.for_label ?? invoice?.service_label ?? 'Payment'}
      subheading={invoice?.request_ref ? `Request ${invoice.request_ref}` : null}
      amountMinor={invoice?.breakdown?.total_minor ?? null}
      sandbox={sandbox}
      error={error}
      onConfirm={() => {
        if (paymentId) navigateStatic(checkoutHref(paymentId));
      }}
    >
      <ProcessingFee processing={processing} />
      <RefundRules target={paymentId ? { paymentId } : null} />
    </PaymentPullUp>
  );
}
