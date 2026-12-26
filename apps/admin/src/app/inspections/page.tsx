'use client';

import { listCatalogSeeds } from '@askalert/catalog';
import { PaymentsList } from '../../components/payments/payment-links';
import { InspectionFunnel } from '../../components/requests/inspection-funnel';
import { formatNairaFromKobo } from '../../lib/format-naira';

export default function InspectionsPage() {
  const services = listCatalogSeeds().flatMap((seed) =>
    seed.services
      .filter((service) => service.inspection_mode !== 'none')
      .map((service) => ({
        category: seed.category_name,
        ...service,
      })),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Inspections</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Each service sets whether a visit is required, the fee bounds, the platform share, the credit window, and the warranty. Bookings land here after a buyer pays a visit fee.
        </p>
      </div>

      <InspectionFunnel />

      <PaymentsList kind="recent_visit_fees" title="Latest visit fee payments" />

      <div className="overflow-x-auto rounded-2xl border border-border bg-card">
        <table className="w-full min-w-[48rem] text-left text-sm">
          <thead className="bg-card-muted text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Service</th>
              <th className="px-3 py-2">Mode</th>
              <th className="px-3 py-2">Type</th>
              <th className="px-3 py-2">Fee</th>
              <th className="px-3 py-2">Share</th>
              <th className="px-3 py-2">Credit</th>
              <th className="px-3 py-2">Warranty</th>
            </tr>
          </thead>
          <tbody>
            {services.map((service) => {
              const fee = service.inspection_fee_bounds[0];
              return (
                <tr key={`${service.category}-${service.slug}`} className="border-t border-border">
                  <td className="px-3 py-3">
                    <p className="font-semibold">{service.name}</p>
                    <p className="text-xs text-muted-foreground">{service.category}</p>
                  </td>
                  <td className="px-3 py-3">{service.inspection_mode}</td>
                  <td className="px-3 py-3">{service.inspection_type ?? '—'}</td>
                  <td className="px-3 py-3">
                    {fee
                      ? `${formatNairaFromKobo(fee.min_minor)} – ${formatNairaFromKobo(fee.max_minor)}`
                      : '—'}
                  </td>
                  <td className="px-3 py-3">{service.platform_share_pct_of_inspection}%</td>
                  <td className="px-3 py-3">
                    {service.credit_policy} · {service.credit_valid_days} days
                  </td>
                  <td className="px-3 py-3">{service.warranty_days} days</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
