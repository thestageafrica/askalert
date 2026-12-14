'use client';

import { Suspense } from 'react';
import { VisitCasesDesk } from '../../components/payments/visit-cases-desk';
import { BookingAppealsDesk } from '../../components/payments/booking-appeals-desk';
import { BookingDisputesDesk } from '../../components/payments/booking-disputes-desk';
import { MoneyReviewsDesk } from '../../components/payments/money-reviews-desk';
import { ClaimsDesk } from '../../components/payments/claims-desk';
import { SupportInboxDesk } from '../../components/support/support-inbox-desk';

export default function DisputesPage() {
  return (
    <div className="space-y-10">
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
        <SupportInboxDesk />
      </Suspense>
      <MoneyReviewsDesk />
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
        <VisitCasesDesk />
      </Suspense>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
        <BookingAppealsDesk />
      </Suspense>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
        <BookingDisputesDesk />
      </Suspense>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
        <ClaimsDesk />
      </Suspense>
    </div>
  );
}
