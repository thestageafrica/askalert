'use client';

import { Suspense } from 'react';
import { ClaimsDesk } from '../../components/payments/claims-desk';

export default function DisputesPage() {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
      <ClaimsDesk />
    </Suspense>
  );
}
