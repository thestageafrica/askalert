import { rankOffers, type VendorOfferInput } from '@askalert/core';
import type { NegotiationPriority, NegotiationSettings } from './types';

export type ShortlistOfferInput = {
  id: string;
  vendorProfileId: string;
  amountMinor: number;
  inspectionFeeMinor?: number | null;
  inspectionCreditMinor?: number | null;
  rating?: number | null;
  distanceKm?: number | null;
  earliestHours?: number | null;
};

export type ShortlistOption = {
  offerId: string;
  vendorProfileId: string;
  amountMinor: number;
  currency: 'NGN';
  reason: string;
  rankScore: number;
  breakdown: {
    priceMinor: number;
    inspectionCreditMinor: number;
    totalMinor: number;
  };
};

function priorityWeight(priority: NegotiationPriority, index: number): number {
  const base = [0.45, 0.25, 0.2, 0.1][index] ?? 0.05;
  void priority;
  return base;
}

/**
 * Build 2–3 shortlist options from structured quotes.
 * Reasons are fact-based only (no invented prices).
 */
export function buildShortlist(input: {
  offers: ShortlistOfferInput[];
  settings: NegotiationSettings;
  maxOptions?: number;
}): ShortlistOption[] {
  const max = Math.min(Math.max(input.maxOptions ?? 3, 2), 3);
  const asOffers: VendorOfferInput[] = input.offers.map((offer) => ({
    id: offer.id,
    vendorProfileId: offer.vendorProfileId,
    vendorUserId: offer.vendorProfileId,
    amountMinor: offer.amountMinor,
    currency: 'NGN',
    message: '',
    status: 'pending',
    vendorRating: offer.rating ?? null,
    createdAt: new Date(0).toISOString(),
  }));
  const ranked = rankOffers(asOffers, {
    budgetMinMinor: null,
    budgetMaxMinor:
      input.settings.ceilingMinor != null
        ? Math.round(input.settings.ceilingMinor * 0.9)
        : null,
  });

  const priorityBoost = new Map<string, number>();
  for (const [index, priority] of input.settings.priorities.entries()) {
    const w = priorityWeight(priority, index);
    for (const row of ranked) {
      const offer = input.offers.find((o) => o.id === row.offer.id);
      if (!offer) continue;
      let bump = 0;
      if (priority === 'price') bump = 1 - Math.min(row.offer.amountMinor / (input.settings.ceilingMinor ?? row.offer.amountMinor * 2), 1);
      if (priority === 'rating') bump = Math.min((offer.rating ?? 4) / 5, 1);
      if (priority === 'distance') bump = offer.distanceKm == null ? 0.5 : Math.max(0, 1 - offer.distanceKm / 20);
      if (priority === 'speed') bump = offer.earliestHours == null ? 0.5 : Math.max(0, 1 - offer.earliestHours / 72);
      priorityBoost.set(offer.id, (priorityBoost.get(offer.id) ?? 0) + bump * w);
    }
  }

  const sorted = [...ranked].sort((a, b) => {
    const sa = a.rankScore + (priorityBoost.get(a.offer.id) ?? 0);
    const sb = b.rankScore + (priorityBoost.get(b.offer.id) ?? 0);
    return sb - sa;
  });

  return sorted.slice(0, max).map((row, index) => {
    const offer = input.offers.find((o) => o.id === row.offer.id)!;
    const credit = Math.max(0, offer.inspectionCreditMinor ?? 0);
    const fee = Math.max(0, offer.inspectionFeeMinor ?? 0);
    const total = offer.amountMinor + fee - credit;
    const reasonParts = [
      index === 0 ? 'Best overall fit' : `Option ${index + 1}`,
      `₦${Math.round(offer.amountMinor / 100).toLocaleString('en-NG')}`,
    ];
    if (credit > 0) {
      reasonParts.push(`₦${Math.round(credit / 100).toLocaleString('en-NG')} inspection credit`);
    }
    if (offer.rating != null) {
      reasonParts.push(`${offer.rating.toFixed(1)} rating`);
    }
    return {
      offerId: offer.id,
      vendorProfileId: offer.vendorProfileId,
      amountMinor: offer.amountMinor,
      currency: 'NGN' as const,
      reason: reasonParts.join(' · '),
      rankScore: row.rankScore + (priorityBoost.get(offer.id) ?? 0),
      breakdown: {
        priceMinor: offer.amountMinor,
        inspectionCreditMinor: credit,
        totalMinor: total,
      },
    };
  });
}
