'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PaymentReturnView } from '../../../../components/app/payment-return-view';

function PaymentReturnBody() {
  const params = useSearchParams();
  // tx_ref from FLW redirect is a hint only — status is always polled server-side
  const paymentId = params.get('payment');
  const bookingId = params.get('booking');
  return (
    <PaymentReturnView
      paymentId={paymentId}
      bookingId={bookingId}
    />
  );
}

export default function PaymentReturnPage() {
  return (
    <Suspense
      fallback={
        <div className="p-4" aria-busy="true">
          <div className="h-40 animate-pulse rounded-2xl bg-card-muted" />
        </div>
      }
    >
      <PaymentReturnBody />
    </Suspense>
  );
}
