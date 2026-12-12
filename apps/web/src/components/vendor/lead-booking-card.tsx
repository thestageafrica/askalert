'use client';

import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { visitWhen } from '@askalert/core';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { fetchLeadBooking, stageLabel, type LeadBooking } from '../../lib/app/booking-links-remote';
import { vendorNextLabel } from '../../lib/app/list-filters';

/** What the lead page says about its booking, with a button straight to it. */
export function LeadBookingCard({ leadId, accepted }: { leadId: string; accepted: boolean }) {
  const [booking, setBooking] = useState<LeadBooking | null | undefined>(undefined);

  useEffect(() => {
    if (!webSupabaseEnabled()) return;
    const client = authClient();
    if (!client) return;
    let cancelled = false;
    void fetchLeadBooking(client, leadId).then((b) => {
      if (!cancelled) setBooking(b);
    });
    return () => {
      cancelled = true;
    };
  }, [leadId]);

  if (booking === undefined) return null;
  if (booking === null && !accepted) return null;

  if (booking === null) {
    return (
      <section aria-label="Booking" className="mt-4 rounded-[1.5rem] border border-border/70 bg-card p-4">
        <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">Booking</h2>
        <p className="mt-2 text-sm text-muted-foreground">No booking yet. The buyer has not paid.</p>
      </section>
    );
  }

  const next = vendorNextLabel(booking.nextActionKey);
  const when = visitWhen(booking.visitAt);
  return (
    <section aria-label="Booking" className="mt-4 rounded-[1.5rem] border border-border/70 bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">Booking</h2>
          <p className="mt-1 text-base font-extrabold text-foreground">{stageLabel(booking.currentStage)}</p>
        </div>
        {booking.amountMinor > 0 ? (
          <p className="text-sm font-semibold text-foreground">{formatNaira(createMoney(booking.amountMinor))}</p>
        ) : null}
      </div>
      {when ? <p className="mt-1 text-sm text-muted-foreground">Visit: {when}</p> : null}
      {next ? (
        <p className="mt-2 inline-flex min-h-8 items-center rounded-full bg-orange-500/15 px-3 text-xs font-bold text-orange-text">
          Next: {next}
        </p>
      ) : null}
      <div className="mt-3">
        <Button href={`/vendor/bookings/detail/?id=${encodeURIComponent(booking.requestId)}`} className="min-h-11">
          Open booking
        </Button>
      </div>
    </section>
  );
}
