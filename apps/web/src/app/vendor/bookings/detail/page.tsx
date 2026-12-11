'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button } from '@askalert/ui';
import { BookingPanel } from '../../../../components/booking/booking-panel';

function VendorBookingDetailBody() {
  const id = useSearchParams().get('id');
  return (
    <div className="space-y-4">
      <Button href="/vendor/bookings/" variant="ghost" className="min-h-11">
        Back to bookings
      </Button>
      <h1 className="text-2xl font-extrabold tracking-tight">Booking</h1>
      {id ? (
        <BookingPanel requestId={id} />
      ) : (
        <p className="text-sm text-muted-foreground">This booking could not be found. Go back and open it again.</p>
      )}
    </div>
  );
}

export default function VendorBookingDetailPage() {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
      <VendorBookingDetailBody />
    </Suspense>
  );
}
