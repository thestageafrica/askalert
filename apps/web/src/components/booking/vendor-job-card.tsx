'use client';

import { areaName, money, type BookingPlan, type VendorJobCard } from '../../lib/app/booking-plan';

/** The vendor's job card: first name, area, date, earnings preview, and the address only after payment. */
export function VendorJobCardView({ plan, card }: { plan: BookingPlan; card: VendorJobCard }) {
  const when = card.visit_at ?? plan.visit_scheduled_at;
  const preview = card.preview_receive_minor;
  return (
    <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">Job</h2>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
        {card.buyer_first_name ? <Row label="Buyer" value={card.buyer_first_name} /> : null}
        {card.area_slug ? <Row label="Area" value={areaName(card.area_slug)} /> : null}
        {when ? (
          <Row
            label="Date"
            value={new Date(when).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
          />
        ) : null}
        <Row
          label="Address"
          value={card.address_unlocked ? (card.address ?? 'Ask the buyer in chat') : 'Shown after the buyer pays'}
        />
      </dl>
      {preview != null && preview > 0 ? (
        <p className="mt-3 rounded-2xl bg-orange-500/10 px-3 py-2 text-sm font-semibold text-foreground">
          You will receive {money(preview)} after commission
        </p>
      ) : null}
      {card.received_minor > 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">Your share of what the buyer paid: {money(card.received_minor)} after commission. It is paid out after checks; see Earnings.</p>
      ) : null}
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold text-foreground">{value}</dd>
    </div>
  );
}
