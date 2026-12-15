'use client';

import { Suspense } from 'react';
import { PayoutsView } from '../../components/payments/payouts-view';
import { BankReviewDesk } from '../../components/payments/bank-review-desk';
import { ReleaseQueue } from '../../components/payments/release-queue';
import { ReconciliationPanel } from '../../components/payments/reconciliation-panel';

export default function PayoutsPage() {
  return (
    <div className="space-y-10">
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
        <ReleaseQueue />
      </Suspense>
      <ReconciliationPanel />
      <BankReviewDesk />
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
        <PayoutsView />
      </Suspense>
    </div>
  );
}
