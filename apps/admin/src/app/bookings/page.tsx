'use client';

import { Suspense } from 'react';
import { BookingsList } from '../../components/bookings/bookings-list';

export default function BookingsPage() {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
      <BookingsList />
    </Suspense>
  );
}
