import { describe, expect, it } from 'vitest';
import type { CategoryMatchingConfig, VendorMatchProfile } from './matching';
import {
  applyFairnessRotation,
  buyerWidenExplanation,
  matchAndPlanOutreach,
  sanitizeLeadPayload,
  shouldRunSecondWave,
  underDailyLeadCap,
} from './request-matching';

const category: CategoryMatchingConfig = {
  slug: 'plumbing',
  max_vendors_per_mission: 8,
  response_deadline_minutes: 180,
  ranking_weights: {
    price: 0.3,
    rating: 0.25,
    response_speed: 0.2,
    proximity: 0.15,
    fit: 0.1,
  },
};

function vendor(id: string, overrides: Partial<VendorMatchProfile> = {}): VendorMatchProfile {
  return {
    vendorProfileId: id,
    vendorUserId: `user-${id}`,
    status: 'approved',
    categorySlugs: ['plumbing'],
    areaSlugs: ['lagos:lekki'],
    verificationTiers: ['phone', 'id'],
    blackoutDates: [],
    rating: 4.5,
    responseSpeedScore: 0.8,
    proximityScore: 0.9,
    fitScore: 0.8,
    rateCard: {
      categorySlug: 'plumbing',
      startingPriceMinor: 25_000_00,
      minPriceMinor: 15_000_00,
      maxPriceMinor: 80_000_00,
    },
    ...overrides,
  };
}

describe('request matching outreach plan', () => {
  it('ranks vendors and splits them into wave 1 and wave 2', () => {
    const plan = matchAndPlanOutreach({
      vendors: [vendor('a'), vendor('b'), vendor('c'), vendor('d'), vendor('e')],
      request: {
        categorySlug: 'plumbing',
        areaSlug: 'lagos:lekki',
        budgetMinMinor: 10_000_00,
        budgetMaxMinor: 100_000_00,
      },
      category,
      vendorsPerRequest: 6,
      settings: { wave1Size: 2, wave2Size: 2 },
    });

    expect(plan.wave1).toHaveLength(2);
    expect(plan.wave2).toHaveLength(2);
    expect(plan.wave1.every((row) => row.wave === 1)).toBe(true);
    expect(plan.wave2.every((row) => row.wave === 2)).toBe(true);
    expect(plan.wave1[0]?.reasons.some((r) => r.code === 'approved')).toBe(true);
    expect(plan.unmetDemand).toBe(false);
  });

  it('flags unmet demand when too few vendors match', () => {
    const plan = matchAndPlanOutreach({
      vendors: [vendor('only')],
      request: {
        categorySlug: 'plumbing',
        areaSlug: 'lagos:lekki',
      },
      category,
      vendorsPerRequest: 4,
      settings: { wave1Size: 3, wave2Size: 3 },
    });
    expect(plan.matchResult.ranked).toHaveLength(1);
    expect(plan.unmetDemand).toBe(true);
  });

  it('rotates equal scores toward vendors with fewer recent leads', () => {
    const a = vendor('a', { rating: 4, responseSpeedScore: 0.5, proximityScore: 0.5, fitScore: 0.5 });
    const b = vendor('b', { rating: 4, responseSpeedScore: 0.5, proximityScore: 0.5, fitScore: 0.5 });
    const ranked = [
      { vendor: a, score: { price: 1, rating: 0.8, response_speed: 0.5, proximity: 0.5, fit: 0.5, total: 0.8 } },
      { vendor: b, score: { price: 1, rating: 0.8, response_speed: 0.5, proximity: 0.5, fit: 0.5, total: 0.8 } },
    ];
    const rotated = applyFairnessRotation(ranked, {
      recentLeadCounts: { a: 5, b: 1 },
    });
    expect(rotated[0]?.vendor.vendorProfileId).toBe('b');
  });

  it('runs a second wave only when wave 1 got too few replies', () => {
    expect(
      shouldRunSecondWave({ wave1LeadCount: 3, replyCount: 0, settings: { secondWaveMinReplies: 1 } }),
    ).toBe(true);
    expect(
      shouldRunSecondWave({ wave1LeadCount: 3, replyCount: 2, settings: { secondWaveMinReplies: 1 } }),
    ).toBe(false);
  });

  it('enforces the daily lead cap', () => {
    expect(underDailyLeadCap({ leadsSentToday: 19, settings: { dailyLeadCap: 20 } })).toBe(true);
    expect(underDailyLeadCap({ leadsSentToday: 20, settings: { dailyLeadCap: 20 } })).toBe(false);
  });

  it('explains widening in plain English', () => {
    expect(buyerWidenExplanation({ neighbouringAreas: true, adjacentServices: false })).toContain(
      'nearby areas',
    );
  });

  it('strips contact fields from lead payloads', () => {
    const clean = sanitizeLeadPayload({
      summary: 'Fix a tap',
      phone: '+2348012345678',
      budgetMaxMinor: 50000,
      buyerEmail: 'x@y.z',
    });
    expect(clean).toEqual({ summary: 'Fix a tap', budgetMaxMinor: 50000 });
  });
});
