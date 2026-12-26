'use client';

import { Suspense } from 'react';
import { PaymentDetail } from '../../../components/payments/payment-detail';

export default function PaymentDetailPage() {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
      <PaymentDetail />
    </Suspense>
  );
}
