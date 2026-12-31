import { createMoney, formatNaira } from '@askalert/payments/browser';
import { stageLabel } from '../../lib/app/booking-links-remote';
import { BOOKING_STEPS, bookingStep } from '../../lib/app/list-cards';
import { vendorBookingTab } from '../../lib/app/list-filters';
import type { JobTone } from '../../lib/app/buyer-jobs';
import { visitTime } from '../../lib/readable';
import { vendorStep } from '../../lib/vendor/next-step';
import type { VendorBooking } from '../../lib/vendor/types';
import { ProgressSteps } from '../app/list-card';
import { Pill } from '../app/job-pill';

const BADGE_TONE: Partial<Record<ReturnType<typeof vendorBookingTab>, JobTone>> = { completed: 'good', disputed: 'wait', cancelled: 'quiet' };

/** One booking in the vendor's list. Built from spans so it can sit inside a link or a button. */
export function BookingCardBody({ booking, now }: { booking: VendorBooking; now: number }) {
  const step = bookingStep(booking);
  const tab = vendorBookingTab(booking, now);
  const over = tab === 'completed' || tab === 'cancelled' || tab === 'disputed';
  const next = over ? null : vendorStep(booking);
  const facts = [booking.serviceName, booking.area, visitTime(booking.visitAt) ?? (over ? null : 'Visit time not set yet')].filter((part) => part && part !== booking.title);
  const closed = tab === 'cancelled';
  return (
    <span className="block space-y-3">
      <span className="flex items-start justify-between gap-3">
        <span className="line-clamp-2 min-w-0 break-words text-base font-extrabold leading-snug text-foreground">{booking.title}</span>
        {booking.amountMinor > 0 && booking.kind !== 'inspection' ? <span className="shrink-0 text-base font-extrabold tabular-nums text-foreground">{formatNaira(createMoney(booking.amountMinor))}</span> : null}
      </span>
      <span className="block text-sm text-muted-foreground">{facts.join(' · ')}</span>
      {step === null || closed ? null : <ProgressSteps label="Job progress" steps={BOOKING_STEPS} current={step} />}
      <span className="flex min-h-8 items-center justify-between gap-3">
        <Pill tone={BADGE_TONE[tab] ?? 'info'}>{closed ? 'Cancelled' : stageLabel(booking.currentStage)}</Pill>
        <span className={next?.yours ? 'text-right text-sm font-extrabold text-orange-text' : 'text-right text-sm text-muted-foreground'}>{next ? next.label : 'Open'}{next && !next.yours ? null : <span aria-hidden> ›</span>}</span>
      </span>
    </span>
  );
}
