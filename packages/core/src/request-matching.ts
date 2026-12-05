import {
  matchVendors,
  resolveTopN,
  type BuyerMatchRequest,
  type CategoryMatchingConfig,
  type MatchVendorsResult,
  type RankedVendorMatch,
  type VendorMatchProfile,
} from './matching';

/** Default pilot outreach settings (also seeded in app_settings). */
export const DEFAULT_OUTREACH_SETTINGS = {
  wave1Size: 3,
  wave2Size: 3,
  wave2DelayMinutes: 30,
  dailyLeadCap: 20,
  secondWaveMinReplies: 1,
  widenNeighbourAreas: true,
} as const;

export type OutreachSettings = {
  wave1Size: number;
  wave2Size: number;
  wave2DelayMinutes: number;
  dailyLeadCap: number;
  secondWaveMinReplies: number;
  widenNeighbourAreas: boolean;
};

export type MatchReasonCode =
  | 'approved'
  | 'category'
  | 'service'
  | 'type'
  | 'coverage'
  | 'verification'
  | 'availability'
  | 'budget'
  | 'price_fit'
  | 'responsiveness'
  | 'reputation'
  | 'instant_quote'
  | 'custom_quote'
  | 'rotated'
  | 'widened_area'
  | 'widened_service';

export type MatchReason = {
  code: MatchReasonCode;
  detail?: string;
};

export type RankedMatchWithReasons = RankedVendorMatch & {
  reasons: MatchReason[];
  wave: 1 | 2;
  rank: number;
  instantQuoteEligible: boolean;
  instantQuoteAmountMinor: number | null;
};

export type OutreachPlan = {
  topN: number;
  wave1: RankedMatchWithReasons[];
  wave2: RankedMatchWithReasons[];
  unmetDemand: boolean;
  minimumRequired: number;
  buyerExplanation: string;
};

export type FairnessInput = {
  /** Recent lead counts by vendor (lower is preferred when scores are close). */
  recentLeadCounts: Record<string, number>;
  /** Score delta within which vendors are treated as equal for rotation. */
  scoreEpsilon?: number;
};

/**
 * Build human-readable match reasons from a ranked vendor and request context.
 */
export function buildMatchReasons(options: {
  vendor: VendorMatchProfile;
  request: BuyerMatchRequest;
  scoreTotal: number;
  instantQuoteEligible: boolean;
  widenedArea?: boolean;
  widenedService?: boolean;
}): MatchReason[] {
  const reasons: MatchReason[] = [
    { code: 'approved' },
    { code: 'category', detail: options.request.categorySlug },
    { code: 'coverage', detail: options.request.areaSlug },
  ];
  if (options.request.minVerificationTier) {
    reasons.push({ code: 'verification', detail: options.request.minVerificationTier });
  }
  if (options.vendor.rateCard) {
    reasons.push({
      code: 'budget',
      detail: `${options.vendor.rateCard.minPriceMinor}-${options.vendor.rateCard.maxPriceMinor}`,
    });
    reasons.push({ code: 'price_fit', detail: String(options.scoreTotal.toFixed(3)) });
  }
  if (options.vendor.responseSpeedScore >= 0.5) {
    reasons.push({ code: 'responsiveness' });
  }
  if ((options.vendor.rating ?? 0) >= 3.5) {
    reasons.push({ code: 'reputation', detail: String(options.vendor.rating) });
  }
  reasons.push({
    code: options.instantQuoteEligible ? 'instant_quote' : 'custom_quote',
  });
  if (options.widenedArea) {
    reasons.push({ code: 'widened_area' });
  }
  if (options.widenedService) {
    reasons.push({ code: 'widened_service' });
  }
  return reasons;
}

/**
 * Rotate among near-equal scores so the same vendors are not always first.
 */
export function applyFairnessRotation(
  ranked: RankedVendorMatch[],
  fairness: FairnessInput,
): RankedVendorMatch[] {
  const epsilon = fairness.scoreEpsilon ?? 0.02;
  const out = [...ranked];
  let i = 0;
  while (i < out.length) {
    let j = i + 1;
    while (
      j < out.length &&
      Math.abs((out[j]?.score.total ?? 0) - (out[i]?.score.total ?? 0)) <= epsilon
    ) {
      j += 1;
    }
    if (j - i > 1) {
      const slice = out.slice(i, j);
      slice.sort((a, b) => {
        const ca = fairness.recentLeadCounts[a.vendor.vendorProfileId] ?? 0;
        const cb = fairness.recentLeadCounts[b.vendor.vendorProfileId] ?? 0;
        if (ca !== cb) {
          return ca - cb;
        }
        return a.vendor.vendorProfileId.localeCompare(b.vendor.vendorProfileId);
      });
      out.splice(i, j - i, ...slice);
    }
    i = j;
  }
  return out;
}

export function planOutreachWaves(options: {
  ranked: RankedMatchWithReasons[];
  settings?: Partial<OutreachSettings>;
}): { wave1: RankedMatchWithReasons[]; wave2: RankedMatchWithReasons[] } {
  const settings = { ...DEFAULT_OUTREACH_SETTINGS, ...options.settings };
  const wave1Size = Math.max(1, settings.wave1Size);
  const wave2Size = Math.max(0, settings.wave2Size);
  const wave1 = options.ranked.slice(0, wave1Size).map((row, index) => ({
    ...row,
    wave: 1 as const,
    rank: index + 1,
  }));
  const wave2 = options.ranked.slice(wave1Size, wave1Size + wave2Size).map((row, index) => ({
    ...row,
    wave: 2 as const,
    rank: wave1.length + index + 1,
  }));
  return { wave1, wave2 };
}

export function shouldRunSecondWave(options: {
  wave1LeadCount: number;
  replyCount: number;
  settings?: Partial<OutreachSettings>;
}): boolean {
  const settings = { ...DEFAULT_OUTREACH_SETTINGS, ...options.settings };
  if (options.wave1LeadCount <= 0) {
    return false;
  }
  return options.replyCount < settings.secondWaveMinReplies;
}

export function underDailyLeadCap(options: {
  leadsSentToday: number;
  settings?: Partial<OutreachSettings>;
}): boolean {
  const settings = { ...DEFAULT_OUTREACH_SETTINGS, ...options.settings };
  return options.leadsSentToday < settings.dailyLeadCap;
}

export function buyerWidenExplanation(options: {
  neighbouringAreas: boolean;
  adjacentServices: boolean;
}): string {
  const parts: string[] = [];
  if (options.neighbouringAreas) {
    parts.push('nearby areas');
  }
  if (options.adjacentServices) {
    parts.push('related services');
  }
  if (parts.length === 0) {
    return 'We are asking more vendors who already match your request.';
  }
  return `We widened the search to include ${parts.join(' and ')} so you get more quotes.`;
}

/**
 * Full matching + wave plan used by unit tests and mirrored by the SQL engine.
 */
export function matchAndPlanOutreach(options: {
  vendors: VendorMatchProfile[];
  request: BuyerMatchRequest;
  category: CategoryMatchingConfig;
  vendorsPerRequest?: number;
  settings?: Partial<OutreachSettings>;
  fairness?: FairnessInput;
  instantQuoteByVendor?: Record<string, { eligible: boolean; amountMinor: number | null }>;
}): OutreachPlan & { matchResult: MatchVendorsResult } {
  const matchResult = matchVendors({
    vendors: options.vendors,
    request: options.request,
    category: options.category,
    vendorsPerRequest: options.vendorsPerRequest,
  });

  const rotated = options.fairness
    ? applyFairnessRotation(matchResult.ranked, options.fairness)
    : matchResult.ranked;

  const withReasons: RankedMatchWithReasons[] = rotated.map((row, index) => {
    const instant = options.instantQuoteByVendor?.[row.vendor.vendorProfileId] ?? {
      eligible: false,
      amountMinor: null,
    };
    return {
      ...row,
      reasons: buildMatchReasons({
        vendor: row.vendor,
        request: options.request,
        scoreTotal: row.score.total,
        instantQuoteEligible: instant.eligible,
      }),
      wave: 1,
      rank: index + 1,
      instantQuoteEligible: instant.eligible,
      instantQuoteAmountMinor: instant.amountMinor,
    };
  });

  const { wave1, wave2 } = planOutreachWaves({
    ranked: withReasons,
    settings: options.settings,
  });

  const topN = resolveTopN(
    options.vendorsPerRequest,
    options.category.max_vendors_per_mission,
  );

  return {
    matchResult,
    topN,
    wave1,
    wave2,
    unmetDemand: matchResult.unmetDemand,
    minimumRequired: matchResult.minimumRequired,
    buyerExplanation: matchResult.unmetDemand
      ? 'Few vendors matched this ask. We logged it so the team can help.'
      : 'We matched vendors who cover your area and service.',
  };
}

/** Strip contact-like keys from a lead payload before persistence. */
export function sanitizeLeadPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const blocked = new Set([
    'phone',
    'email',
    'contact',
    'address',
    'phone_e164',
    'buyerPhone',
    'buyerEmail',
    'buyer_contact',
  ]);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (blocked.has(key) || blocked.has(key.toLowerCase())) {
      continue;
    }
    out[key] = value;
  }
  return out;
}
