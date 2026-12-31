import { Suspense } from 'react';
import { VendorBookings } from '../../../components/vendor/vendor-bookings';

export default function VendorBookingsPage() {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
      <VendorBookings />
    </Suspense>
  );
}
