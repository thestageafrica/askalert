'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PaymentReturnView } from '../../../../components/app/payment-return-view';

function PaymentReturnBody() {
  const params = useSearchParams();
  return (
    <PaymentReturnView
      paymentId={params.get('payment')}
      bookingId={params.get('booking')}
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
