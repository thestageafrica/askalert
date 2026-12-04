import type { WhatsAppTemplateRecord } from './types';

export type QualityRating = 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN';

export type MessagingLimitTier =
  | 'TIER_250'
  | 'TIER_1K'
  | 'TIER_10K'
  | 'TIER_100K'
  | 'TIER_UNLIMITED'
  | 'UNKNOWN';

export type GraphPhoneHealth = {
  qualityRating: QualityRating;
  messagingLimitTier: MessagingLimitTier;
  verifiedName: string | null;
  displayPhoneNumber: string | null;
};

/** Parse Meta Graph API phone-number health response safely. */
export function parseGraphPhoneHealth(payload: unknown): GraphPhoneHealth {
  const obj =
    payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const rawQuality = String(obj.quality_rating ?? '').toUpperCase();
  const qualityRating: QualityRating =
    rawQuality === 'GREEN' || rawQuality === 'YELLOW' || rawQuality === 'RED'
      ? rawQuality
      : 'UNKNOWN';

  const rawTier = String(obj.messaging_limit_tier ?? '').toUpperCase();
  const messagingLimitTier: MessagingLimitTier =
    rawTier === 'TIER_250' ||
    rawTier === 'TIER_1K' ||
    rawTier === 'TIER_10K' ||
    rawTier === 'TIER_100K' ||
    rawTier === 'TIER_UNLIMITED'
      ? rawTier
      : 'UNKNOWN';

  return {
    qualityRating,
    messagingLimitTier,
    verifiedName: typeof obj.verified_name === 'string' ? obj.verified_name : null,
    displayPhoneNumber:
      typeof obj.display_phone_number === 'string' ? obj.display_phone_number : null,
  };
}

export type TemplateHealthSummary = {
  total: number;
  approved: number;
  rejected: number;
  pendingOrDraft: number;
  disabledOrPaused: number;
  unusedTemplates: string[];
  totalSends: number;
  totalFailures: number;
};

export function summarizeTemplateHealth(
  templates: Pick<
    WhatsAppTemplateRecord,
    'name' | 'status' | 'sendCount' | 'failureCount'
  >[],
): TemplateHealthSummary {
  let approved = 0;
  let rejected = 0;
  let pendingOrDraft = 0;
  let disabledOrPaused = 0;
  let totalSends = 0;
  let totalFailures = 0;
  const unusedTemplates: string[] = [];

  for (const t of templates) {
    if (t.status === 'approved') approved += 1;
    else if (t.status === 'rejected') rejected += 1;
    else if (t.status === 'draft' || t.status === 'submitted') pendingOrDraft += 1;
    else disabledOrPaused += 1;

    const sends = t.sendCount ?? 0;
    const fails = t.failureCount ?? 0;
    totalSends += sends;
    totalFailures += fails;
    if (sends === 0) unusedTemplates.push(t.name);
  }

  return {
    total: templates.length,
    approved,
    rejected,
    pendingOrDraft,
    disabledOrPaused,
    unusedTemplates: unusedTemplates.sort(),
    totalSends,
    totalFailures,
  };
}
