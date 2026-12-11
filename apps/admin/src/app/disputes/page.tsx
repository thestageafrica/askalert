'use client';

import { Suspense } from 'react';
import { BookingDisputesDesk } from '../../components/payments/booking-disputes-desk';
import { ClaimsDesk } from '../../components/payments/claims-desk';

export default function DisputesPage() {
  return (
    <div className="space-y-10">
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
        <BookingDisputesDesk />
      </Suspense>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
        <ClaimsDesk />
      </Suspense>
    </div>
  );
}
