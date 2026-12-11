'use client';

import { Suspense } from 'react';
import { BookingDetail } from '../../../components/bookings/booking-detail';

export default function BookingDetailPage() {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
      <BookingDetail />
    </Suspense>
  );
}
