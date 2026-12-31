'use client';

import { useEffect, useState } from 'react';
import { fetchBookingPlan, type BookingPlan } from '../../lib/app/booking-plan';
import { authClient } from '../../lib/auth/supabase-auth';
import { ReviewCard } from '../booking/review-card';

/** What the buyer said after the job, once it is done. */
export function LeadReview({ bookingId }: { bookingId: string }) {
  const [review, setReview] = useState<BookingPlan['review']>(null);
  useEffect(() => {
    const client = authClient();
    if (!client) return;
    let off = false;
    void fetchBookingPlan(client, bookingId).then((result) => {
      if (!off && result.ok) setReview(result.plan.review);
    });
    return () => {
      off = true;
    };
  }, [bookingId]);
  return review ? <ReviewCard review={review} role="vendor" /> : null;
}
