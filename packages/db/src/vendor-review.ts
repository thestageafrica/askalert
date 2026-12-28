import { z } from 'zod';
import type { AdminUiRole } from './admin-roles';

/**
 * Admin vendor review rules (Prompt 72).
 * The same rules live in SQL (supabase/migrations/20260362000001_admin_vendor_review.sql).
 * The database is the one that enforces them. This file is what the screens and tests use.
 */

export const VENDOR_REVIEW_ACTIONS = [
  'approve',
  'request_info',
  'reject',
  'suspend',
  'unsuspend',
] as const;
export type VendorReviewAction = (typeof VENDOR_REVIEW_ACTIONS)[number];

/** Mirrors admin_review_vendor(): who may take each action. */
export function vendorActionAllowed(role: AdminUiRole, action: VendorReviewAction): boolean {
  if (action === 'request_info') {
    return role === 'super_admin' || role === 'operations' || role === 'support';
  }
  return role === 'super_admin' || role === 'operations';
}

/** Mirrors admin_list_vendor_documents() and admin_open_vendor_document(). read_only is out. */
export function canViewVendorFiles(role: AdminUiRole): boolean {
  return role === 'super_admin' || role === 'operations' || role === 'support';
}

/** Mirrors admin_get_vendor(): the identity check result, guarantor and checklist notes. */
export function canViewVendorIdentity(role: AdminUiRole): boolean {
  return canViewVendorFiles(role);
}

/** Mirrors admin_set_vendor_check(). */
export function canTickReviewChecks(role: AdminUiRole): boolean {
  return role === 'super_admin' || role === 'operations';
}

// ---------------------------------------------------------------------------
// Statuses shown in the queue
// ---------------------------------------------------------------------------

export const VENDOR_QUEUE_STATUSES = [
  'pending_review',
  'needs_info',
  'approved',
  'rejected',
  'suspended',
] as const;
export type VendorQueueStatus = (typeof VENDOR_QUEUE_STATUSES)[number];

const STATUS_TEXT: Readonly<Record<string, string>> = {
  draft: 'Draft',
  pending_review: 'Waiting for review',
  needs_info: 'Waiting for the vendor',
  approved: 'Approved',
  rejected: 'Rejected',
  suspended: 'Suspended',
};

export function vendorStatusLabel(status: string): string {
  return STATUS_TEXT[status] ?? 'Unknown';
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days since a date. Never negative. Null when there is no date. Mirrors admin_list_vendors(). */
export function daysWaiting(since: string | null, now: Date): number | null {
  if (!since) {
    return null;
  }
  const diff = now.getTime() - new Date(since).getTime();
  if (Number.isNaN(diff)) {
    return null;
  }
  return Math.max(0, Math.floor(diff / DAY_MS));
}

// ---------------------------------------------------------------------------
// The checklist
// ---------------------------------------------------------------------------

export const BASE_REVIEW_CHECKS = [
  'id_matches_name',
  'selfie_holds_id',
  'passport_photo_present',
] as const;

export type ReviewCheckInput = {
  entityType: 'individual' | 'business';
  /** "category/service" for every regulated service the vendor picked. */
  regulatedServiceRefs: readonly string[];
  /** True when any picked service has presence checks on. */
  presenceRequired: boolean;
};

/** Mirrors vendor_review_required_checks(). */
export function requiredReviewChecks(input: ReviewCheckInput): string[] {
  const checks: string[] = [...BASE_REVIEW_CHECKS];
  if (input.entityType === 'business') {
    checks.push('business_registration_matches');
  }
  for (const ref of input.regulatedServiceRefs) {
    const key = `licence:${ref}`;
    if (!checks.includes(key)) {
      checks.push(key);
    }
  }
  if (input.presenceRequired) {
    checks.push('proof_of_address_matches', 'guarantor_reached', 'work_sample_reviewed');
  }
  return checks;
}

/** Mirrors vendor_review_open_checks(): required but not ticked, in A to Z order. */
export function openReviewChecks(required: readonly string[], done: readonly string[]): string[] {
  const ticked = new Set(done);
  return required.filter((key) => !ticked.has(key)).sort();
}

const CHECK_TEXT: Readonly<Record<string, string>> = {
  id_matches_name: 'The ID matches the name on the profile',
  selfie_holds_id: 'The selfie shows the same person holding the ID',
  passport_photo_present: 'The passport photo is clear and shows a face',
  business_registration_matches: 'The registration (CAC, RC or BN) matches the business name',
  proof_of_address_matches: 'The proof of address matches the home address',
  guarantor_reached: 'The guarantor was called and confirmed',
  work_sample_reviewed: 'The work sample looks like real work',
};

/** Plain-English line for a checklist key. Unknown keys fall back to the key. */
export function reviewCheckLabel(key: string, serviceName?: (ref: string) => string | undefined): string {
  const known = CHECK_TEXT[key];
  if (known) {
    return known;
  }
  const licence = /^licence:([a-z0-9-]+\/[a-z0-9-]+)$/.exec(key);
  if (licence?.[1]) {
    const name = serviceName?.(licence[1]);
    return name ? `The licence for ${name} is real and in date` : 'The licence is real and in date';
  }
  return key;
}

/** What an admin must type in when ticking this item. */
export function reviewCheckNeeds(key: string): 'call_date' | 'licence_number' | null {
  if (key === 'guarantor_reached') {
    return 'call_date';
  }
  if (key.startsWith('licence:')) {
    return 'licence_number';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Approve rules
// ---------------------------------------------------------------------------

export type ApproveTier = 'phone' | 'id' | 'business';

export type TierResult =
  | { ok: true; tiers: Array<'phone' | 'id' | 'business'> }
  | { ok: false; error: 'tier_not_available' | 'tier_not_supported' };

/**
 * The tier follows the evidence. Mirrors the tier lines in admin_review_vendor().
 * trusted is never given here. It waits until there are completed jobs to point at.
 */
export function approvalTiers(
  entityType: 'individual' | 'business',
  requested?: string | null,
): TierResult {
  const asked = requested?.trim() || (entityType === 'business' ? 'business' : 'id');
  if (asked !== 'phone' && asked !== 'id' && asked !== 'business') {
    return { ok: false, error: 'tier_not_available' };
  }
  if (asked === 'business' && entityType !== 'business') {
    return { ok: false, error: 'tier_not_supported' };
  }
  if (asked === 'phone') {
    return { ok: true, tiers: ['phone'] };
  }
  if (asked === 'id') {
    return { ok: true, tiers: ['phone', 'id'] };
  }
  return { ok: true, tiers: ['phone', 'id', 'business'] };
}

/** The tiers an admin may pick for this vendor. */
export function selectableTiers(entityType: 'individual' | 'business'): ApproveTier[] {
  return entityType === 'business' ? ['phone', 'id', 'business'] : ['phone', 'id'];
}

export type ApproveBlocker =
  | { kind: 'missing'; items: string[] }
  | { kind: 'files'; reasons: string[] }
  | { kind: 'checklist'; keys: string[] };

/** Mirrors the three gates in admin_review_vendor('approve'), in the same order. */
export function approveBlockers(input: {
  missingItems: readonly string[];
  documentBlockers: ReadonlyArray<{ reason: string }>;
  openChecks: readonly string[];
}): ApproveBlocker[] {
  const blockers: ApproveBlocker[] = [];
  if (input.missingItems.length > 0) {
    blockers.push({ kind: 'missing', items: [...input.missingItems] });
  }
  if (input.documentBlockers.length > 0) {
    blockers.push({
      kind: 'files',
      reasons: [...new Set(input.documentBlockers.map((blocker) => blocker.reason))].sort(),
    });
  }
  if (input.openChecks.length > 0) {
    blockers.push({ kind: 'checklist', keys: [...input.openChecks].sort() });
  }
  return blockers;
}

// ---------------------------------------------------------------------------
// Messages to the vendor
// ---------------------------------------------------------------------------

export const VENDOR_MESSAGE_MAX = 1000;
export const VENDOR_REASON_MAX = 500;
export const VENDOR_REASON_MIN = 5;

/**
 * The message goes to the vendor. It must not carry a phone number, an ID number or an email.
 * Mirrors the check in admin_review_vendor(). Dates and amounts are fine.
 */
export function messageHasPersonalData(text: string): boolean {
  return /[0-9][0-9 -]{8,}[0-9]/.test(text) || text.includes('@');
}

/** Items an admin can ask a vendor to fix. The code is what the database stores. */
export const REQUEST_INFO_ITEMS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'doc:government_id', label: 'Photo of the government ID' },
  { code: 'doc:selfie_with_id', label: 'Selfie holding the ID' },
  { code: 'doc:passport_photo', label: 'Passport photo' },
  { code: 'doc:live_face', label: 'Live face photo' },
  { code: 'doc:proof_of_address', label: 'Proof of home address' },
  { code: 'doc:business_registration', label: 'Business registration' },
  { code: 'doc:business_address_proof', label: 'Proof of business address' },
  { code: 'doc:guarantor_id', label: 'Guarantor ID' },
  { code: 'doc:work_sample', label: 'Work sample' },
  { code: 'doc:licence', label: 'Licence or permit' },
  { code: 'legal_name', label: 'Legal name' },
  { code: 'home_address', label: 'Home address' },
  { code: 'business_address', label: 'Business address' },
  { code: 'rc_or_bn_number', label: 'RC or BN number' },
  { code: 'guarantor_details', label: 'Guarantor details' },
];

const ITEM_PATTERN =
  /^(doc:[a-z_]+|licence:[a-z0-9-]{1,60}\/[a-z0-9-]{1,80}:[a-z0-9-]{1,80}|[a-z_]{2,40})$/;

/** Mirrors the item check in admin_review_vendor('request_info'). */
export function validRequestItems(items: readonly string[]): boolean {
  return items.length >= 1 && items.length <= 30 && items.every((item) => ITEM_PATTERN.test(item));
}

// ---------------------------------------------------------------------------
// What admins read: plain-English lines
// ---------------------------------------------------------------------------

const MISSING_TEXT_FOR_ADMIN: Readonly<Record<string, string>> = {
  display_name: 'Display name',
  business_name: 'Business name',
  categories: 'At least one category',
  areas: 'At least one area',
  legal_name: 'Legal name',
  home_address: 'Home address',
  business_address: 'Business address',
  date_of_birth: 'Date of birth',
  id_number: 'ID number',
  weekly_hours: 'Weekly hours',
  rate_cards: 'A price for at least one service',
  rc_or_bn_number: 'RC or BN number',
  guarantor_name: 'Guarantor name',
  guarantor_relationship: 'How the guarantor knows the vendor',
  guarantor_phone: 'Guarantor phone number',
  face_check: 'Face check',
  'doc:government_id': 'Photo of the government ID',
  'doc:selfie_with_id': 'Selfie holding the ID',
  'doc:passport_photo': 'Passport photo',
  'doc:live_face': 'Live face photo',
  'doc:business_registration': 'Business registration',
  'doc:business_address_proof': 'Proof of business address',
  'doc:guarantor_id': 'Guarantor ID',
  'doc:proof_of_address': 'Proof of home address',
  'doc:work_sample': 'Work sample',
};

/** One line per missing code, written for an admin. Unknown codes are shown as they are. */
export function describeMissingForAdmin(codes: readonly string[]): string[] {
  return codes.map((code) => {
    const known = MISSING_TEXT_FOR_ADMIN[code];
    if (known) {
      return known;
    }
    const licence = /^licence:([a-z0-9-]+\/[a-z0-9-]+):([a-z0-9-]+)$/.exec(code);
    if (licence?.[1] && licence[2]) {
      return `Licence document (${licence[2]}) for ${licence[1]}`;
    }
    return code;
  });
}

const BLOCK_REASON_TEXT: Readonly<Record<string, string>> = {
  scanning: 'A file is still being scanned.',
  rejected: 'A file was rejected by the scanner.',
  expired: 'A file is out of date.',
};

export function describeApproveBlockers(blockers: readonly ApproveBlocker[]): string[] {
  const lines: string[] = [];
  for (const blocker of blockers) {
    if (blocker.kind === 'missing') {
      lines.push(`Still missing: ${describeMissingForAdmin(blocker.items).join(', ')}.`);
    } else if (blocker.kind === 'files') {
      for (const reason of blocker.reasons) {
        lines.push(BLOCK_REASON_TEXT[reason] ?? 'A file is not ready.');
      }
    } else {
      lines.push(
        `Checklist still open: ${blocker.keys.map((key) => reviewCheckLabel(key)).join('; ')}.`,
      );
    }
  }
  return lines;
}

/** Plain-English text for the errors the review functions raise. */
export function describeReviewError(message: string): string {
  if (message.includes('not_authorised') || message.includes('permission denied')) {
    return 'Your role cannot do this.';
  }
  const incomplete = /incomplete:([a-z0-9_:,/-]+)/.exec(message);
  if (incomplete?.[1]) {
    return `The vendor has not finished. Still missing: ${describeMissingForAdmin(incomplete[1].split(',')).join(', ')}.`;
  }
  const files = /document_blockers:([a-z,]+)/.exec(message);
  if (files?.[1]) {
    return files[1]
      .split(',')
      .map((reason) => BLOCK_REASON_TEXT[reason] ?? 'A file is not ready.')
      .join(' ');
  }
  const open = /checklist_open:([a-z0-9_:,/-]+)/.exec(message);
  if (open?.[1]) {
    return `Finish the checklist first: ${open[1]
      .split(',')
      .map((key) => reviewCheckLabel(key))
      .join('; ')}.`;
  }
  const known: ReadonlyArray<[string, string]> = [
    ['not_pending', 'This vendor is not waiting for review.'],
    ['not_reviewable', 'This vendor can no longer be reviewed this way.'],
    ['not_approved', 'Only an approved vendor can be suspended.'],
    ['not_suspended', 'This vendor is not suspended.'],
    ['tier_not_available', 'That tier cannot be given yet.'],
    ['tier_not_supported', 'That tier does not fit this kind of vendor.'],
    ['reason_required', 'Add a reason of at least 5 characters.'],
    ['message_required', 'Add a message to the vendor of at least 5 characters.'],
    ['items_required', 'Pick at least one thing for the vendor to fix.'],
    ['invalid_items', 'One of the items is not valid.'],
    ['message_has_personal_data', 'Take phone numbers, ID numbers and emails out of the message.'],
    ['text_too_long', 'That text is too long.'],
    ['unknown_check', 'That check does not apply to this vendor.'],
    ['call_date_required', 'Add the date you called the guarantor. It cannot be in the future.'],
    ['licence_number_required', 'Add the licence number (3 to 60 characters).'],
    [
      'sandbox_identity_cannot_approve',
      'This face check ran in BytID sandbox mode, which is not a real verification. Reset the face check for a real run or mark it manually verified after reviewing the ID and selfie.',
    ],
    ['invalid_action', 'That action is not supported.'],
    ['no_profile', 'We could not find that vendor.'],
    ['no_document', 'We could not find that file.'],
    ['file_deleted', 'This file was deleted because its time was up.'],
  ];
  for (const [code, text] of known) {
    if (message.includes(code)) {
      return text;
    }
  }
  return 'We could not do that. Please try again.';
}

// ---------------------------------------------------------------------------
// Replies from the database. Checked with Zod before the screens use them.
// ---------------------------------------------------------------------------

export const vendorQueueRowSchema = z.object({
  id: z.string().uuid(),
  display_name: z.string(),
  business_name: z.string().nullable(),
  entity_type: z.enum(['individual', 'business']),
  status: z.string(),
  category_slugs: z.array(z.string()),
  area_slugs: z.array(z.string()),
  submitted_at: z.string().nullable(),
  days_waiting: z.number().int().nullable(),
  identity_check_status: z.string().nullable(),
});
export type VendorQueueRow = z.infer<typeof vendorQueueRowSchema>;

const reviewCheckRowSchema = z.object({
  check_key: z.string(),
  recorded_by: z.string().nullable(),
  recorded_at: z.string(),
  note: z.string().nullable(),
  data: z.record(z.unknown()),
});
export type VendorReviewCheckRow = z.infer<typeof reviewCheckRowSchema>;

const weekDaySchema = z
  .object({
    day: z.union([z.string(), z.number()]),
    open: z.boolean(),
    from: z.string().optional(),
    to: z.string().optional(),
  })
  .passthrough();

const rateCardSchema = z
  .object({
    categorySlug: z.string(),
    serviceSlug: z.string(),
    priceMinor: z.number().int().optional(),
    minChargeMinor: z.number().int().optional(),
    bands: z.array(z.object({ priceMinor: z.number().int() }).passthrough()).optional(),
    status: z.string().optional(),
    minNoticeHours: z.number().optional(),
    depositPct: z.number().optional(),
  })
  .passthrough();
export type VendorRateCardView = z.infer<typeof rateCardSchema>;

export const vendorDetailSchema = z.object({
  id: z.string().uuid(),
  entity_type: z.enum(['individual', 'business']),
  display_name: z.string(),
  legal_name: z.string().nullable(),
  date_of_birth: z.string().nullable(),
  home_address: z.string().nullable(),
  business_name: z.string().nullable(),
  business_address: z.string().nullable(),
  business_description: z.string().nullable().optional().default(''),
  rc_or_bn_number: z.string().nullable(),
  status: z.string(),
  verification_tiers: z.array(z.string()),
  category_slugs: z.array(z.string()),
  area_slugs: z.array(z.string()),
  weekly_hours: z.array(weekDaySchema).catch([]),
  blackout_dates: z.array(z.string()),
  type_slugs_by_category: z.record(z.array(z.string())).catch({}),
  service_slugs_by_category: z.record(z.array(z.string())).catch({}),
  service_rate_cards: z.array(rateCardSchema).catch([]),
  payout_status: z.string(),
  payout: z
    .object({
      bank_name: z.string(),
      account_name: z.string().nullable(),
      account_number_last4: z.string(),
    })
    .nullable(),
  submitted_at: z.string().nullable(),
  reviewed_at: z.string().nullable(),
  review_reason: z.string().nullable(),
  review_items: z.array(z.string()),
  missing_items: z.array(z.string()),
  required_checks: z.array(z.string()),
  can_see_sensitive: z.boolean(),
  // Only sent to super admin, operations and support.
  id_number_kind: z.string().nullable().optional(),
  id_last4: z.string().nullable().optional(),
  identity_check_status: z.string().optional(),
  identity_check_env: z.enum(['sandbox', 'production']).nullable().optional(),
  identity_check_enabled: z.boolean().optional(),
  identity_kill_switch: z.boolean().optional(),
  face_check_mode: z.string().optional(),
  identity_checks: z
    .array(
      z.object({
        id: z.string(),
        provider: z.string(),
        environment: z.enum(['sandbox', 'production']),
        status: z.string(),
        verdict: z.string().nullable().optional(),
        error_code: z.string().nullable().optional(),
        created_at: z.string(),
        completed_at: z.string().nullable().optional(),
      }),
    )
    .optional(),
  guarantor: z
    .object({
      name: z.string().nullable(),
      relationship: z.string().nullable(),
      phone_last4: z.string().nullable(),
    })
    .optional(),
  checks: z.array(reviewCheckRowSchema).optional(),
  document_blockers: z
    .array(z.object({ document_id: z.string(), kind: z.string(), reason: z.string() }))
    .optional(),
});
export type VendorDetail = z.infer<typeof vendorDetailSchema>;

export const vendorFileRowSchema = z.object({
  id: z.string().uuid(),
  kind: z.string(),
  file_name: z.string(),
  mime: z.string(),
  bytes: z.number().int(),
  storage_path: z.string(),
  status: z.string(),
  scanned: z.boolean(),
  scan_result: z.unknown(),
  expires_at: z.string().nullable(),
  created_at: z.string(),
  service_ref: z.string().nullable(),
  requirement_key: z.string().nullable(),
  capture_purpose: z.string().nullable(),
});
export type VendorFileRow = z.infer<typeof vendorFileRowSchema>;

// ---------------------------------------------------------------------------
// Calls. A thin layer over the database functions.
// ---------------------------------------------------------------------------

type Rpc = (
  name: string,
  args?: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

export type VendorReviewClient = { rpc: Rpc };

export type ReviewResult<T> = { ok: true; value: T } | { ok: false; error: string };

export type QueueFilters = {
  status: string | null;
  entityType: string | null;
  category: string | null;
  area: string | null;
};

export async function listVendorQueue(
  client: VendorReviewClient,
  filters: QueueFilters,
): Promise<ReviewResult<VendorQueueRow[]>> {
  const { data, error } = await client.rpc('admin_list_vendors', {
    p_status: filters.status,
    p_entity_type: filters.entityType,
    p_category: filters.category,
    p_area: filters.area,
    p_limit: 200,
  });
  if (error) {
    return { ok: false, error: describeReviewError(error.message) };
  }
  const parsed = z.array(vendorQueueRowSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'The vendor list came back in a shape we did not expect.' };
  }
  return { ok: true, value: parsed.data };
}

export async function getVendorDetail(
  client: VendorReviewClient,
  vendorProfileId: string,
): Promise<ReviewResult<VendorDetail>> {
  const { data, error } = await client.rpc('admin_get_vendor', { p_vendor_profile_id: vendorProfileId });
  if (error) {
    return { ok: false, error: describeReviewError(error.message) };
  }
  const parsed = vendorDetailSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'The vendor came back in a shape we did not expect.' };
  }
  return { ok: true, value: parsed.data };
}

export async function listVendorFiles(
  client: VendorReviewClient,
  vendorProfileId: string,
): Promise<ReviewResult<VendorFileRow[]>> {
  const { data, error } = await client.rpc('admin_list_vendor_documents', {
    p_vendor_profile_id: vendorProfileId,
  });
  if (error) {
    return { ok: false, error: describeReviewError(error.message) };
  }
  const parsed = z.array(vendorFileRowSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'The file list came back in a shape we did not expect.' };
  }
  return { ok: true, value: parsed.data };
}

export async function setVendorCheck(
  client: VendorReviewClient,
  input: {
    vendorProfileId: string;
    key: string;
    done: boolean;
    note?: string;
    callDate?: string;
    licenceNumber?: string;
  },
): Promise<ReviewResult<null>> {
  const data: Record<string, string> = {};
  if (input.callDate) {
    data.call_date = input.callDate;
  }
  if (input.licenceNumber) {
    data.licence_number = input.licenceNumber;
  }
  const { error } = await client.rpc('admin_set_vendor_check', {
    p_vendor_profile_id: input.vendorProfileId,
    p_check_key: input.key,
    p_done: input.done,
    p_note: input.note?.trim() || null,
    p_data: data,
  });
  if (error) {
    return { ok: false, error: describeReviewError(error.message) };
  }
  return { ok: true, value: null };
}

export async function reviewVendorProfile(
  client: VendorReviewClient,
  input: {
    vendorProfileId: string;
    action: VendorReviewAction;
    reason?: string;
    message?: string;
    tier?: string | null;
    items?: readonly string[];
  },
): Promise<ReviewResult<{ status: string }>> {
  const { data, error } = await client.rpc('admin_review_vendor', {
    p_vendor_id: input.vendorProfileId,
    p_action: input.action,
    p_reason: input.reason ?? '',
    p_message: input.message ?? '',
    p_tier: input.tier ?? null,
    p_items: input.items ?? [],
  });
  if (error) {
    return { ok: false, error: describeReviewError(error.message) };
  }
  const parsed = z.object({ status: z.string() }).safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'The reply came back in a shape we did not expect.' };
  }
  return { ok: true, value: parsed.data };
}

/** Full guarantor phone. Needs a reason. The database writes an audit row every time. */
export async function revealGuarantorPhone(
  client: VendorReviewClient,
  vendorProfileId: string,
  reason: string,
): Promise<ReviewResult<string>> {
  const { data, error } = await client.rpc('admin_reveal_guarantor_phone', {
    p_vendor_profile_id: vendorProfileId,
    p_reason: reason,
  });
  if (error) {
    return {
      ok: false,
      error: error.message.includes('reason_required')
        ? 'Add a reason of at least 5 characters.'
        : error.message.includes('no_guarantor_phone')
          ? 'No guarantor phone is saved.'
          : describeReviewError(error.message),
    };
  }
  const parsed = z.string().safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'The reply came back in a shape we did not expect.' };
  }
  return { ok: true, value: parsed.data };
}

export type ResolveIdentityAction = 'reset_retry' | 'mark_manual_verified';

/** Admin recovery for a failed, stuck, or sandbox face check. Always audited with a reason. */
export async function resolveVendorIdentityCheck(
  client: VendorReviewClient,
  input: {
    vendorProfileId: string;
    action: ResolveIdentityAction;
    reason: string;
  },
): Promise<ReviewResult<{ status: string }>> {
  const { data, error } = await client.rpc('admin_resolve_identity_check', {
    p_vendor_profile_id: input.vendorProfileId,
    p_action: input.action,
    p_reason: input.reason,
  });
  if (error) {
    return { ok: false, error: describeReviewError(error.message) };
  }
  const parsed = z.object({ status: z.string() }).safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'The reply came back in a shape we did not expect.' };
  }
  return { ok: true, value: parsed.data };
}
