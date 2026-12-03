import { REQUEST_INFO_ITEMS, describeMissingForAdmin } from './vendor-review';
import { describeMissingItems } from './vendor-verification';

/**
 * Prompt 73: what a vendor sees after the admin decides.
 * The words and the "Fix this" steps live here as plain functions so they can be tested.
 * The database mirrors the step table in vendor_step_for_item(). One shared fixture file
 * (vendor-steps.fixture.json) keeps the two in line.
 */

export const VENDOR_STEP_IDS = [
  'who',
  'categories',
  'types',
  'services',
  'rate_cards',
  'areas',
  'availability',
  'documents',
  'payout',
  'review',
] as const;

export type VendorStepId = (typeof VENDOR_STEP_IDS)[number];

const WHO_ITEMS = new Set([
  'display_name',
  'legal_name',
  'date_of_birth',
  'home_address',
  'business_name',
  'business_address',
  'rc_or_bn_number',
  'id_number',
]);

const DOCUMENT_ITEMS = new Set([
  'face_check',
  'guarantor_details',
  'guarantor_name',
  'guarantor_relationship',
  'guarantor_phone',
]);

/** The onboarding step where a vendor fixes one item the admin listed. */
export function stepForReviewItem(code: string): VendorStepId {
  if (code.startsWith('doc:') || code.startsWith('licence:') || DOCUMENT_ITEMS.has(code)) {
    return 'documents';
  }
  if (WHO_ITEMS.has(code)) {
    return 'who';
  }
  switch (code) {
    case 'categories':
      return 'categories';
    case 'areas':
      return 'areas';
    case 'weekly_hours':
      return 'availability';
    case 'rate_cards':
      return 'rate_cards';
    default:
      return 'review';
  }
}

/** The step named in a link such as /vendor/onboarding/?step=documents. Null if it is not a real step. */
export function stepFromSearch(search: string): VendorStepId | null {
  const value = new URLSearchParams(search).get('step');
  return VENDOR_STEP_IDS.find((step) => step === value) ?? null;
}

export function onboardingStepHref(step: VendorStepId): string {
  return `/vendor/onboarding/?step=${step}`;
}

export type ReviewItemLabelContext = Parameters<typeof describeMissingItems>[1];

/** One short noun phrase for an item the admin listed. */
export function reviewItemLabel(code: string, context: ReviewItemLabelContext = {}): string {
  const listed = REQUEST_INFO_ITEMS.find((item) => item.code === code);
  if (listed) {
    return listed.label;
  }
  if (code.startsWith('licence:')) {
    const phrase = describeMissingItems([code], context)[0] ?? 'The required licence';
    return phrase.charAt(0).toUpperCase() + phrase.slice(1);
  }
  const line = describeMissingForAdmin([code])[0];
  // An unknown code comes back unchanged. A vendor should never read a raw code.
  return line && line !== code ? line : 'Something on your profile';
}

export type VendorStatus =
  | 'draft'
  | 'pending_review'
  | 'needs_info'
  | 'approved'
  | 'rejected'
  | 'suspended';

export type VendorTier = 'phone' | 'id' | 'business' | 'trusted';

const TIER_LABELS: Readonly<Record<VendorTier, string>> = {
  phone: 'Phone checked',
  id: 'ID checked',
  business: 'Business verified',
  trusted: 'Trusted',
};

const TIER_ORDER: readonly VendorTier[] = ['phone', 'id', 'business', 'trusted'];

/** The highest level the vendor holds. */
export function highestTierLabel(tiers: readonly string[]): string {
  const held = TIER_ORDER.filter((tier) => tiers.includes(tier));
  const top = held[held.length - 1];
  return top ? TIER_LABELS[top] : TIER_LABELS.phone;
}

/** Leads open only for an approved vendor. */
export function leadsUnlocked(status: VendorStatus): boolean {
  return status === 'approved';
}

/** A vendor may send the profile back after fixing it. The server runs the full checks again. */
export function canResubmit(status: VendorStatus): boolean {
  return status === 'needs_info' || status === 'rejected' || status === 'draft';
}

export type ReviewItemView = { code: string; label: string; step: VendorStepId };

export type VendorStatusView = {
  status: VendorStatus;
  tone: 'neutral' | 'waiting' | 'action' | 'good' | 'bad';
  headline: string;
  body: string;
  /** The words the admin wrote for the vendor. Shown as a quote. */
  message: string | null;
  items: ReviewItemView[];
  canResubmit: boolean;
  /** True when the vendor can apply again after a rejection. */
  canReapply: boolean;
  leadsUnlocked: boolean;
  tierLabel: string | null;
  support: { label: string; href: string } | null;
};

export const SUPPORT_ROUTE = { label: 'Contact support', href: '/contact/' } as const;

export function vendorStatusView(input: {
  status: VendorStatus;
  reviewReason: string | null;
  reviewItems: readonly string[];
  tiers: readonly string[];
  labelContext?: ReviewItemLabelContext;
}): VendorStatusView {
  const message = input.reviewReason?.trim() ? input.reviewReason.trim() : null;
  const base = {
    status: input.status,
    message: null,
    items: [] as ReviewItemView[],
    canResubmit: canResubmit(input.status),
    canReapply: false,
    leadsUnlocked: leadsUnlocked(input.status),
    tierLabel: null,
    support: null,
  };

  switch (input.status) {
    case 'draft':
      return {
        ...base,
        tone: 'neutral',
        headline: 'Finish your profile',
        body: 'Add your details, then send them in for review.',
      };
    case 'pending_review':
      return {
        ...base,
        tone: 'waiting',
        headline: 'In review',
        body: 'We are checking your details. Most checks take 1 to 2 working days.',
      };
    case 'needs_info': {
      const items = input.reviewItems.map((code) => ({
        code,
        label: reviewItemLabel(code, input.labelContext),
        step: stepForReviewItem(code),
      }));
      return {
        ...base,
        tone: 'action',
        headline: 'We need a bit more from you',
        body:
          items.length > 0
            ? 'Fix the items below, then send your profile back.'
            : 'Read the note below, then send your profile back.',
        message,
        items,
      };
    }
    case 'rejected':
      return {
        ...base,
        tone: 'bad',
        headline: 'We could not approve your profile',
        body: 'You can fix your profile and apply again.',
        message,
        canReapply: true,
      };
    case 'approved':
      return {
        ...base,
        tone: 'good',
        headline: 'You are approved',
        body: 'Leads are open. You can reply to them now.',
        tierLabel: highestTierLabel(input.tiers),
      };
    case 'suspended':
      return {
        ...base,
        tone: 'bad',
        headline: 'Your account is paused',
        body: 'You will not get new leads while it is paused. Contact support if you have questions.',
        message,
        support: { ...SUPPORT_ROUTE },
      };
  }
}
