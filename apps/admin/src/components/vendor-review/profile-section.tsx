import { createMoney, formatNaira } from '@askalert/payments/browser';
import type { VendorDetail, VendorRateCardView } from '@askalert/db';
import { formatWhen, labelForSlug } from '../../lib/vendor-review';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border/50 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-semibold">{value || 'Not given'}</dd>
    </div>
  );
}

function cardPrice(card: VendorRateCardView): string {
  const minor = card.priceMinor ?? card.bands?.[0]?.priceMinor;
  return minor === undefined ? 'No price set' : `From ${formatNaira(createMoney(minor))}`;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dayName(day: string | number): string {
  if (typeof day === 'number') {
    return DAY_NAMES[day % 7] ?? String(day);
  }
  return day.charAt(0).toUpperCase() + day.slice(1, 3);
}

/** What the vendor told us. Every role sees this. */
export function ProfileSection({ detail }: { detail: VendorDetail }) {
  const business = detail.entity_type === 'business';
  const openDays = detail.weekly_hours.filter((day) => day.open);

  return (
    <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-extrabold">Profile</h2>
      <dl className="mt-3 text-sm">
        <Row label="Type" value={business ? 'Registered business' : 'Person'} />
        <Row label="Display name" value={detail.display_name} />
        <Row label="Legal name" value={detail.legal_name ?? ''} />
        <Row label="Date of birth" value={detail.date_of_birth ?? ''} />
        <Row label="Home address" value={detail.home_address ?? ''} />
        {business ? (
          <>
            <Row label="Business name" value={detail.business_name ?? ''} />
            <Row label="Business address" value={detail.business_address ?? ''} />
            <Row label="RC or BN number" value={detail.rc_or_bn_number ?? ''} />
          </>
        ) : null}
        <Row label="Categories" value={detail.category_slugs.map(labelForSlug).join(', ')} />
        <Row label="Areas" value={detail.area_slugs.map(labelForSlug).join(', ')} />
        <Row label="Tiers now" value={detail.verification_tiers.join(', ')} />
        <Row label="Sent in" value={formatWhen(detail.submitted_at)} />
      </dl>

      <h3 className="mt-5 text-sm font-extrabold">Business description</h3>
      <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">
        {detail.business_description?.trim() || 'Not given.'}
      </p>

      <h3 className="mt-5 text-sm font-extrabold">Services and prices</h3>
      {Object.keys(detail.service_slugs_by_category).length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">No services picked.</p>
      ) : (
        <ul className="mt-2 space-y-1 text-sm">
          {Object.entries(detail.service_slugs_by_category).map(([category, services]) => (
            <li key={category}>
              <span className="font-semibold">{labelForSlug(category)}:</span>{' '}
              {services.map(labelForSlug).join(', ') || 'None'}
            </li>
          ))}
        </ul>
      )}
      {detail.service_rate_cards.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">No prices set.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {detail.service_rate_cards.map((card) => (
            <li
              key={`${card.categorySlug}/${card.serviceSlug}`}
              className="flex flex-wrap justify-between gap-2 text-sm"
            >
              <span className="font-semibold">
                {labelForSlug(card.categorySlug)} · {labelForSlug(card.serviceSlug)}
              </span>
              <span>{cardPrice(card)}</span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="mt-5 text-sm font-extrabold">Hours</h3>
      <p className="mt-2 text-sm text-muted-foreground">
        {openDays.length === 0
          ? 'No open days.'
          : openDays.map((day) => `${dayName(day.day)} ${day.from ?? ''}-${day.to ?? ''}`).join(' · ')}
        {detail.blackout_dates.length > 0
          ? ` Days off: ${detail.blackout_dates.join(', ')}.`
          : ''}
      </p>

      <h3 className="mt-5 text-sm font-extrabold">Payout</h3>
      {detail.payout ? (
        <p className="mt-2 text-sm">
          {detail.payout.bank_name}
          {detail.payout.account_name ? `, ${detail.payout.account_name}` : ''}, account ending{' '}
          {detail.payout.account_number_last4}.{' '}
          <span className="text-muted-foreground">Payout status: {detail.payout_status}.</span>
        </p>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">No payout account yet.</p>
      )}
    </section>
  );
}
