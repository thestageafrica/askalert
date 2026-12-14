import type { BookingPlan } from '../../lib/app/booking-plan';

/** The rating after it is sent: the buyer sees what they wrote, the vendor sees what was said. */
export function ReviewCard({ review, role }: { review: NonNullable<BookingPlan['review']>; role: BookingPlan['caller_role'] }) {
  const vendor = role === 'vendor';
  return (
    <section aria-label="Rating and review" className="rounded-[1.5rem] border border-success/40 bg-success/10 p-4">
      <p className="text-base font-extrabold text-foreground">
        {vendor ? 'The buyer rated you' : 'You have successfully rated this vendor'}
      </p>
      <p className="mt-2 text-lg font-bold text-foreground">
        <span aria-hidden className="text-orange-text">
          {'★'.repeat(review.rating)}
          {'☆'.repeat(5 - review.rating)}
        </span>
        <span className="ml-2 text-sm">{review.rating} out of 5</span>
      </p>
      <p className="mt-1 whitespace-pre-line break-words text-sm text-foreground">
        {review.comment.trim() || (vendor ? 'No written review.' : 'You did not add a written review.')}
      </p>
    </section>
  );
}
