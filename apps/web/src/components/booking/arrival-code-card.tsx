'use client';

import type { BookingPlan } from '../../lib/app/booking-plan';

/**
 * The buyer's arrival code. The buyer reads it out when the vendor arrives; the vendor is never
 * sent it. Shown only to the buyer, only while the visit is still ahead.
 */
export function ArrivalCodeCard({ plan }: { plan: BookingPlan }) {
  const code = plan.arrival_code;
  if (plan.caller_role !== 'buyer' || !code || plan.terminal) return null;
  if (plan.current_stage !== 'visit') return null;
  return (
    <section
      aria-label="Arrival code"
      className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm"
    >
      <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">Arrival code</h2>
      <p className="mt-2 text-sm text-foreground">Give this code to the vendor when they arrive.</p>
      <p
        className="mt-3 select-all text-center text-4xl font-extrabold tracking-[0.4em] text-foreground"
        aria-label={`Arrival code ${code.split('').join(' ')}`}
      >
        {code}
      </p>
      <p className="mt-3 text-xs text-muted-foreground">
        Only give it to someone who is at your door for this booking. AskAlert never asks for it by phone or chat.
      </p>
    </section>
  );
}
