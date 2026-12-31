import type {
  VendorDocumentKind as DbVendorDocumentKind,
  VendorDocumentStatus,
} from '@askalert/db';

export const VENDOR_STATUSES = [
  'draft',
  'pending_review',
  'needs_info',
  'approved',
  'rejected',
  'suspended',
] as const;

export type VendorStatus = (typeof VENDOR_STATUSES)[number];

export const VERIFICATION_TIERS = ['phone', 'id', 'business', 'trusted'] as const;
export type VerificationTier = (typeof VERIFICATION_TIERS)[number];

export const ONBOARDING_STEPS = [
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

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number];

export type VendorEntityType = 'individual' | 'business';

/** Legacy per-category rate card (v1 onboarding). */
export type RateCard = {
  categorySlug: string;
  startingPriceMinor: number;
  minPriceMinor: number;
  maxPriceMinor: number;
  unit: string;
  notes: string;
};

export type ServiceRateCardBand = {
  dimMin: number;
  dimMax: number;
  basis: 'per_unit' | 'total';
  priceMinor: number;
  currency: 'NGN';
  label?: string;
};

export type ServiceRateCardPackage = {
  slug: string;
  name: string;
  priceMinor: number;
  inclusions: string[];
};

export type ServiceRateCardAddon = {
  id: string;
  name: string;
  priceMinor: number;
  basis: 'per_unit' | 'total' | 'flat';
};

export type ServiceRateCard = {
  categorySlug: string;
  serviceSlug: string;
  appliesToTypeSlugs: string[] | 'all';
  bands: ServiceRateCardBand[];
  priceMinor?: number;
  minChargeMinor?: number;
  packages: ServiceRateCardPackage[];
  allowCustomQuoteLarger: boolean;
  addons: ServiceRateCardAddon[];
  minNoticeHours: number;
  depositPct: number;
  inclusions: string[];
  exclusions: string[];
  notes: string;
  status: 'draft' | 'active' | 'paused';
  updatedAt: string;
};

export type WeekDay =
  | 'mon'
  | 'tue'
  | 'wed'
  | 'thu'
  | 'fri'
  | 'sat'
  | 'sun';

export type DayHours = {
  day: WeekDay;
  open: boolean;
  start: string;
  end: string;
};

export type VendorDocumentKind = DbVendorDocumentKind;

export type VendorDocument = {
  id: string;
  kind: VendorDocumentKind;
  fileName: string;
  mime: string;
  bytes: number;
  /** Path in the private bucket. Without Supabase it is a local preview address. */
  path: string;
  ownerUserId: string;
  /** True only when a real scanner gave a result. */
  scanned: boolean;
  status: VendorDocumentStatus;
  /** Set for documents that run out, such as a licence. */
  expiresAt: string | null;
  createdAt: string;
  /** For a licence: "category/service" it was uploaded for. */
  serviceRef?: string | null;
  /** For a licence: which required document it covers. */
  requirementKey?: string | null;
  /** For a live face: taken during onboarding or before an inspection visit. */
  capturePurpose?: 'onboarding' | 'inspection' | null;
};

export type PayoutDetails = {
  bankName: string;
  accountName: string;
  /** Full number kept in memory for draft; masked for display. */
  accountNumber: string;
};

export type VendorProfileDraft = {
  entityType: VendorEntityType;
  displayName: string;
  /** Full name exactly as it appears on the government ID. */
  legalName: string;
  dateOfBirth: string;
  /** Home address. Required for individual vendors and for the owner of a registered business. */
  address: string;
  businessName: string;
  /** Registered / operating address for business vendors. */
  businessAddress: string;
  /** Brief description of the vendor's business and experience (optional, max 500 chars). */
  businessDescription: string;
  /** CAC RC number or registered business name (BN) number. Business vendors only. */
  rcOrBnNumber: string;
  /** Guarantor, needed when a picked service has presence checks on. */
  guarantorName: string;
  guarantorRelationship: string;
  /** Typed number. Kept in memory only. The server stores it encrypted. */
  guarantorPhone: string;
  /** Last 4 digits of the saved guarantor number, read back from the server. */
  guarantorPhoneLast4: string;
  /** 11-digit NIN or BVN. Kept in memory only. The server stores it encrypted. */
  ninOrBvn: string;
  /** Which number the vendor gave. */
  idKind: 'nin' | 'bvn';
  /** Last 4 digits of the saved number, read back from the server. */
  idLast4: string;
  categorySlugs: string[];
  typeSlugsByCategory: Record<string, string[]>;
  serviceSlugsByCategory: Record<string, string[]>;
  serviceRateCards: ServiceRateCard[];
  areaSlugs: string[];
  /** Legacy v1 rate cards — kept for migration display only. */
  rateCards?: RateCard[];
  weeklyHours: DayHours[];
  blackoutDates: string[];
  documents: VendorDocument[];
  payout: PayoutDetails;
  status: VendorStatus;
  verificationTiers: VerificationTier[];
  currentStep: OnboardingStepId;
  submittedAt: string | null;
  /** Result of the face check. Set by the server. The app reads it and never writes it. */
  identityCheckStatus: string;
  /** What the admin wrote for the vendor. Set by the server. The app reads it and never writes it. */
  reviewReason: string | null;
  /** Codes of the items the admin asked the vendor to fix. Set by the server. */
  reviewItems: string[];
  updatedAt: string;
};

export type VendorLeadStatus =
  | 'new'
  | 'quoted'
  | 'declined'
  | 'questioned'
  | 'accepted'
  | 'booked'
  | 'completed'
  | 'cancelled'
  | 'expired';

export type VendorQuoteStatus =
  | 'sent'
  | 'viewed'
  | 'countered'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'withdrawn';

export type VendorQuoteKind = 'instant' | 'rate_card' | 'custom' | 'inspection_offer';

export type VendorQuoteRevision = {
  revision: number;
  amountMinor: number;
  breakdown: Record<string, unknown>;
  message: string;
  createdByChannel: string;
  createdAt: string;
};

export type VendorQuote = {
  id: string;
  status: VendorQuoteStatus;
  kind: VendorQuoteKind;
  amountMinor: number;
  breakdown: Record<string, unknown>;
  message: string;
  revision: number;
  validUntil: string | null;
  createdByChannel: string;
  createdAt: string;
  revisions: VendorQuoteRevision[];
};

export type VendorLeadPhoto = {
  url: string;
  /** Where it is kept, to ask for a new link when it is opened. */
  path?: string;
  label?: string;
};

/** What the buyer wrote on the request form. */
export type LeadBrief = {
  problem?: string;
  inspectionRequested?: boolean;
  inspectionDate?: string;
  inspectionTime?: string;
  /** Older requests had one free-text "preferred time" box. */
  preferredSlots?: string;
  jobDate?: string;
  jobTime?: string;
};

export type VendorLead = {
  brief?: LeadBrief;
  id: string;
  /** The reference ID quoted to support. */
  publicRef?: string | null;
  categorySlug: string;
  categoryName: string;
  title: string;
  /** The area's name. Null when the request has none. */
  area: string | null;
  summary: string;
  status: VendorLeadStatus;
  /** A dispute on the lead's booking is open or being reviewed. */
  underReview?: boolean;
  /** Set when the lead's booking has ended. */
  closed?: 'completed' | 'cancelled';
  createdAt: string;
  updatedAt?: string;
  expiresAt?: string | null;
  unread?: boolean;
  /** Staff chose this vendor for the request. */
  matchedByTeam?: boolean;
  chatId?: string;
  requestId?: string | null;
  buyerAlias?: string | null;
  photos?: VendorLeadPhoto[];
  transcript?: string | null;
  deadline?: string | null;
  activeQuote?: {
    id: string;
    status: VendorQuoteStatus;
    amountMinor: number;
    kind: VendorQuoteKind;
    validUntil: string | null;
  } | null;
  quotes?: VendorQuote[];
};

export type VendorBooking = {
  id: string;
  leadId: string;
  title: string;
  amountMinor: number;
  when: string;
  status: 'upcoming' | 'done' | 'cancelled' | 'paid' | 'awaiting_payment' | string;
  kind?: 'booking' | 'inspection';
  rawStatus?: string;
  scheduledAt?: string | null;
  checkInCode?: string | null;
  startedAt?: string | null;
  buyerConfirmedAt?: string | null;
  completedAt?: string | null;
  slotLabel?: string | null;
  serviceSlug?: string | null;
  serviceName?: string | null;
  /** The area's name, from the lead for the same request. */
  area?: string | null;
  visitAt?: string | null;
  /** Who asked to move the visit, while the answer is still waiting. */
  visitChangeBy?: 'buyer' | 'vendor' | null;
  currentStage?: string | null;
  nextActionKey?: string | null;
  paidOutMinor?: number;
  owedMinor?: number;
};

export type VendorDashboardStats = {
  quotesSent: number;
  bookings: number;
  responseRate: number;
  acceptanceRate: number;
};

export type VendorDeskFilter =
  | 'open'
  | 'quoted'
  | 'in_conversation'
  | 'accepted'
  | 'completed'
  | 'declined'
  | 'expired';

export const DEFAULT_WEEKLY_HOURS: DayHours[] = [
  { day: 'mon', open: true, start: '09:00', end: '18:00' },
  { day: 'tue', open: true, start: '09:00', end: '18:00' },
  { day: 'wed', open: true, start: '09:00', end: '18:00' },
  { day: 'thu', open: true, start: '09:00', end: '18:00' },
  { day: 'fri', open: true, start: '09:00', end: '18:00' },
  { day: 'sat', open: true, start: '10:00', end: '16:00' },
  { day: 'sun', open: false, start: '10:00', end: '16:00' },
];