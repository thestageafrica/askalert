'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PaymentReturnView } from '../../../../components/app/payment-return-view';

function PaymentReturnBody() {
  const params = useSearchParams();
  // Everything in the address is a hint. The ?status= word is deliberately not read: the server decides.
  const paymentId = params.get('payment');
  const bookingId = params.get('booking');
  const txRef = params.get('tx_ref');
  return (
    <PaymentReturnView
      paymentId={paymentId}
      bookingId={bookingId}
      txRef={txRef}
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
