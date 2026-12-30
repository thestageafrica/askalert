'use client';

import { MyId } from '../../../components/app/my-id';
import { areaDisplayName } from '@askalert/db';
import { Button } from '@askalert/ui';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { categoryVendorRequirementLabels } from '../../../lib/vendor/vendor-catalog';
import { useVendorStore } from '../../../lib/vendor/vendor-store';
import { useCategories } from '../../../lib/use-categories';
import { PortfolioManager } from '../../../components/vendor-card/portfolio-manager';
import { VendorPreview, VendorRatings } from '../../../components/vendor-card/vendor-preview';

export default function VendorProfilePreviewPage() {
  const { draft } = useVendorStore();
  const { categories } = useCategories();
  const visitBadges = categoryVendorRequirementLabels(draft.categorySlugs);
  const areaNames = draft.areaSlugs.map((slug) => areaDisplayName(slug)).join(', ');

  return (
    <div className="mx-auto max-w-2xl">
      <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Your profile</p>
      <h1 className="mt-2 text-3xl font-extrabold tracking-tight">
        {draft.displayName || 'Your vendor name'}
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {draft.entityType === 'business' && draft.businessName
          ? draft.businessName
          : 'Individual vendor'}{' '}
        · Lagos Nigeria
      </p>
      <div className="mt-4"><MyId /></div>

      <div className="mt-6 overflow-hidden rounded-[1.75rem] border border-border/60 bg-card shadow-sm">
        <div className="bg-gradient-to-r from-navy-950 to-navy-900 px-5 py-6 text-surface">
          <p className="text-sm text-surface/70">Verification</p>
          <p className="mt-1 text-lg font-extrabold capitalize">
            {draft.verificationTiers.join(' · ')}
          </p>
          <p className="mt-3 text-xs uppercase tracking-wide text-orange-400">
            Status · {draft.status.replace('_', ' ')}
          </p>
        </div>
        <div className="space-y-4 p-5">
          {draft.businessDescription.trim() ? (
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                About
              </p>
              <p className="mt-1 whitespace-pre-line text-sm text-foreground">
                {draft.businessDescription}
              </p>
            </div>
          ) : null}
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Categories
            </p>
            <p className="mt-1 text-sm font-semibold text-foreground">
              {draft.categorySlugs
                .map((slug) => categories.find((item) => item.slug === slug)?.name ?? slug)
                .join(', ') || '—'}
            </p>
          </div>
          {visitBadges.length > 0 ? (
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Before a visit
              </p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {visitBadges.map((label) => (
                  <li
                    key={label}
                    className="rounded-full bg-surface-subtle px-3 py-1 text-xs font-bold text-foreground"
                  >
                    {label}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Service areas
            </p>
            <p className="mt-1 text-sm font-semibold text-foreground">{areaNames || '—'}</p>
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              From
            </p>
            <ul className="mt-2 space-y-2">
              {(draft.rateCards ?? []).map((card) => (
                <li
                  key={card.categorySlug}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-surface-subtle px-3 py-2 text-sm"
                >
                  <span className="font-semibold">{card.categorySlug}</span>
                  <span>
                    {formatNaira(createMoney(card.startingPriceMinor))} / {card.unit}
                  </span>
                </li>
              ))}
              {(draft.rateCards ?? []).length === 0 ? (
                <li className="text-sm text-muted-foreground">No rate cards yet.</li>
              ) : null}
            </ul>
          </div>
        </div>
      </div>

      <div className="mt-8 space-y-6">
        <VendorPreview />
        <PortfolioManager categoryName={(slug) => categories.find((c) => c.slug === slug)?.name ?? slug} />
        <VendorRatings />
      </div>

      <Button href="/vendor/" className="mt-6" variant="secondary">
        Back to dashboard
      </Button>
    </div>
  );
}
