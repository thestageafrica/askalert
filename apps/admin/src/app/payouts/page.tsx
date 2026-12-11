'use client';

import { Suspense } from 'react';
import { PayoutsView } from '../../components/payments/payouts-view';

export default function PayoutsPage() {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
      <PayoutsView />
    </Suspense>
  );
}
