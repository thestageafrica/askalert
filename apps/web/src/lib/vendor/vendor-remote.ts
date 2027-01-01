import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_PRESENCE_RULES,
  describeMissingItems,
  normalizePhoneE164,
  presenceRulesFromRows,
  type AskAlertSupabase,
  type PresenceRules,
} from '@askalert/db';
import { countOf } from '@askalert/core';
import { z } from 'zod';
import {
  dayHoursSchema,
  serviceRateCardSchema,
  vendorStatusSchema,
  verificationTierSchema,
} from './schemas';
import {
  DEFAULT_WEEKLY_HOURS,
  ONBOARDING_STEPS,
  type OnboardingStepId,
  type VendorProfileDraft,
} from './types';
import { MISSING_LABEL_CONTEXT } from './verification';

const onboardingDataSchema = z
  .object({
    typeSlugsByCategory: z.record(z.string(), z.array(z.string())).default({}),
    serviceSlugsByCategory: z.record(z.string(), z.array(z.string())).default({}),
    serviceRateCards: z.array(serviceRateCardSchema).default([]),
  })
  .passthrough();

/** One vendor_profiles row as the app reads it. */
export const vendorRowSchema = z.object({
  id: z.string(),
  entity_type: z.enum(['individual', 'business']),
  display_name: z.string(),
  legal_name: z.string().nullable().default(''),
  date_of_birth: z.string().nullable(),
  home_address: z.string().nullable().default(''),
  business_name: z.string().nullable(),
  business_address: z.string().nullable().default(''),
  business_description: z.string().nullable().optional().default(''),
  rc_or_bn_number: z.string().nullable().default(''),
  guarantor_name: z.string().nullable().default(''),
  guarantor_relationship: z.string().nullable().default(''),
  guarantor_phone_last4: z.string().nullable().default(null),
  id_number_kind: z.enum(['nin', 'bvn']).nullable(),
  nin_last4: z.string().nullable(),
  bvn_last4: z.string().nullable(),
  category_slugs: z.array(z.string()),
  area_slugs: z.array(z.string()),
  weekly_hours: z.array(dayHoursSchema),
  blackout_dates: z.array(z.string()),
  current_step: z.string(),
  status: vendorStatusSchema,
  verification_tiers: z.array(verificationTierSchema),
  submitted_at: z.string().nullable(),
  updated_at: z.string(),
  review_reason: z.string().nullable().optional(),
  review_items: z
    .array(z.string())
    .nullish()
    .transform((items) => items ?? []),
  identity_check_status: z.string().default('self_declared'),
  onboarding_data: onboardingDataSchema,
});

export type VendorRow = z.infer<typeof vendorRowSchema>;

export const vendorPayoutRowSchema = z.object({
  bank_name: z.string(),
  account_name: z.string().nullable(),
  account_number_last4: z.string(),
});

export type VendorPayoutRow = z.infer<typeof vendorPayoutRowSchema>;

function isStepId(value: string): value is OnboardingStepId {
  return (ONBOARDING_STEPS as readonly string[]).includes(value);
}

/** Columns the vendor may write. Status, tiers and review fields stay on the server. */
export function draftToRow(draft: VendorProfileDraft, userId: string): Record<string, unknown> {
  return {
    user_id: userId,
    entity_type: draft.entityType,
    display_name: draft.displayName,
    legal_name: draft.legalName,
    date_of_birth: draft.dateOfBirth || null,
    home_address: draft.address,
    business_name: draft.businessName || null,
    business_address: draft.businessAddress,
    business_description: draft.businessDescription.trim(),
    rc_or_bn_number: draft.rcOrBnNumber.trim(),
    category_slugs: draft.categorySlugs,
    area_slugs: draft.areaSlugs,
    weekly_hours: draft.weeklyHours,
    blackout_dates: draft.blackoutDates,
    current_step: draft.currentStep,
    onboarding_data: {
      typeSlugsByCategory: draft.typeSlugsByCategory,
      serviceSlugsByCategory: draft.serviceSlugsByCategory,
      serviceRateCards: draft.serviceRateCards,
    },
    updated_at: new Date().toISOString(),
  };
}

/** Build a draft from the server row. In-memory fields come from `base`. */
export function rowToDraft(
  row: VendorRow,
  payout: VendorPayoutRow | null,
  base: VendorProfileDraft,
): VendorProfileDraft {
  return {
    ...base,
    entityType: row.entity_type,
    displayName: row.display_name,
    legalName: row.legal_name ?? '',
    dateOfBirth: row.date_of_birth ?? '',
    address: row.home_address ?? '',
    businessName: row.business_name ?? '',
    businessAddress: row.business_address ?? '',
    businessDescription: row.business_description ?? '',
    rcOrBnNumber: row.rc_or_bn_number ?? '',
    guarantorName: row.guarantor_name ?? '',
    guarantorRelationship: row.guarantor_relationship ?? '',
    guarantorPhoneLast4: row.guarantor_phone_last4 ?? '',
    idKind: row.id_number_kind ?? 'nin',
    idLast4: row.nin_last4 ?? row.bvn_last4 ?? '',
    categorySlugs: row.category_slugs,
    typeSlugsByCategory: row.onboarding_data.typeSlugsByCategory,
    serviceSlugsByCategory: row.onboarding_data.serviceSlugsByCategory,
    serviceRateCards: row.onboarding_data.serviceRateCards,
    areaSlugs: row.area_slugs,
    weeklyHours: row.weekly_hours.length === 7 ? row.weekly_hours : DEFAULT_WEEKLY_HOURS,
    blackoutDates: row.blackout_dates,
    payout: {
      bankName: payout?.bank_name ?? base.payout.bankName,
      accountName: payout?.account_name ?? base.payout.accountName,
      accountNumber: base.payout.accountNumber,
    },
    status: row.status,
    verificationTiers: row.verification_tiers,
    currentStep: isStepId(row.current_step) ? row.current_step : 'who',
    submittedAt: row.submitted_at,
    identityCheckStatus: row.identity_check_status,
    reviewReason: row.review_reason ?? null,
    reviewItems: row.review_items,
    updatedAt: row.updated_at,
  };
}

/** True when the draft holds something worth saving. */
export function hasDraftContent(draft: VendorProfileDraft): boolean {
  return Boolean(
    draft.displayName.trim() ||
      draft.legalName.trim() ||
      draft.dateOfBirth ||
      draft.address.trim() ||
      draft.businessName.trim() ||
      draft.businessDescription.trim() ||
      draft.rcOrBnNumber.trim() ||
      draft.guarantorName.trim() ||
      draft.ninOrBvn ||
      draft.categorySlugs.length > 0 ||
      draft.areaSlugs.length > 0 ||
      draft.currentStep !== 'who',
  );
}

const MISSING_FIELD_LABELS: Record<string, string> = {
  display_name: 'your display name',
  legal_name: 'your legal name',
  date_of_birth: 'a date of birth (18 or older)',
  home_address: 'your home address',
  business_name: 'the business name',
  business_address: 'the business address',
  id_number: 'your NIN or BVN',
  categories: 'at least one category',
  areas: 'at least one service area',
  weekly_hours: 'at least one open day',
  rate_cards: 'prices for your services',
};

/** Turn a submit_vendor_profile error into plain English. */
export function describeSubmitError(
  message: string,
  context: Parameters<typeof describeMissingItems>[1] = {},
): string {
  if (message.includes('already_submitted')) {
    return 'This profile is already with our team.';
  }
  if (message.includes('no_profile')) {
    return 'Save your profile first, then submit.';
  }
  const incomplete = /incomplete:([a-z0-9_:,/-]+)/.exec(message);
  if (incomplete?.[1]) {
    const labels = incomplete[1]
      .split(',')
      .map(
        (key) =>
          MISSING_FIELD_LABELS[key] ??
          describeMissingItems([key], context)[0] ??
          key.replace(/[_:/-]+/g, ' '),
      );
    return `Add ${labels.join(', ')} before you submit.`;
  }
  return 'Could not submit your profile. Try again.';
}

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

export type LoadResult =
  | { ok: true; row: VendorRow | null; payout: VendorPayoutRow | null }
  | { ok: false; error: string };

export async function loadRemoteVendor(
  client: AskAlertSupabase,
  userId: string,
): Promise<LoadResult> {
  const db = remote(client);
  const { data, error } = await db
    .from('vendor_profiles')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    return { ok: false, error: 'Could not load your profile.' };
  }
  if (!data) {
    return { ok: true, row: null, payout: null };
  }
  const parsed = vendorRowSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Your saved profile could not be read.' };
  }

  const { data: payoutData } = await db
    .from('vendor_payout_details')
    .select('bank_name, account_name, account_number_last4')
    .eq('vendor_profile_id', parsed.data.id)
    .maybeSingle();
  const payout = vendorPayoutRowSchema.safeParse(payoutData);

  return { ok: true, row: parsed.data, payout: payout.success ? payout.data : null };
}

/** The fields only the server changes: what the admin decided, and the checks it ran. */
const feedbackRowSchema = z.object({
  status: vendorStatusSchema,
  verification_tiers: z.array(verificationTierSchema),
  review_reason: z.string().nullable(),
  review_items: z
    .array(z.string())
    .nullish()
    .transform((items) => items ?? []),
  identity_check_status: z.string(),
});

export type VendorFeedback = {
  status: VendorProfileDraft['status'];
  verificationTiers: VendorProfileDraft['verificationTiers'];
  reviewReason: string | null;
  reviewItems: string[];
  identityCheckStatus: string;
};

/** Read the decision fields again. Returns null when it cannot be read, so the screen stays as it is. */
export async function loadVendorFeedback(
  client: AskAlertSupabase,
  userId: string,
): Promise<VendorFeedback | null> {
  const { data, error } = await remote(client)
    .from('vendor_profiles')
    .select('status, verification_tiers, review_reason, review_items, identity_check_status')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) {
    return null;
  }
  const parsed = feedbackRowSchema.safeParse(data);
  if (!parsed.success) {
    return null;
  }
  return {
    status: parsed.data.status,
    verificationTiers: parsed.data.verification_tiers,
    reviewReason: parsed.data.review_reason,
    reviewItems: parsed.data.review_items,
    identityCheckStatus: parsed.data.identity_check_status,
  };
}

/**
 * Put the server's decision into the draft and leave everything the vendor typed alone.
 * Returns the same object when nothing changed, so the screen does not redraw or save.
 */
export function applyVendorFeedback(
  draft: VendorProfileDraft,
  feedback: VendorFeedback,
): VendorProfileDraft {
  const same =
    draft.status === feedback.status &&
    draft.reviewReason === feedback.reviewReason &&
    draft.identityCheckStatus === feedback.identityCheckStatus &&
    draft.verificationTiers.join(',') === feedback.verificationTiers.join(',') &&
    draft.reviewItems.join(',') === feedback.reviewItems.join(',');
  if (same) {
    return draft;
  }
  return {
    ...draft,
    status: feedback.status,
    verificationTiers: feedback.verificationTiers,
    reviewReason: feedback.reviewReason,
    reviewItems: feedback.reviewItems,
    identityCheckStatus: feedback.identityCheckStatus,
  };
}

/** Remembers what was already sent, so autosave does not resend an identity number or a guarantor. */
export type IdentityMemo = { sent: string; guarantorSent: string };

export type SaveResult =
  | { ok: true; idLast4: string | null; guarantorLast4: string | null; profileId: string }
  | { ok: false; error: string };

/** Fingerprint of the guarantor fields. The number is turned into E.164 first. */
export function guarantorFingerprint(draft: VendorProfileDraft): string | null {
  const name = draft.guarantorName.trim();
  const relationship = draft.guarantorRelationship.trim();
  if (name.length < 2 || relationship.length < 2) {
    return null;
  }
  return `${name}|${relationship}|${normalizePhoneE164(draft.guarantorPhone) ?? ''}`;
}

/** The one refusal a vendor can fix. Everything else is a failed save. */
export function saveProblem(message: string): string {
  const most = /too_many_service_areas: (\d+)/.exec(message)?.[1];
  return most ? `You can have up to ${countOf(Number(most), 'service area')}. Remove some, then save again.` : 'Could not save. Check your connection and retry.';
}

export async function saveRemoteVendor(
  client: AskAlertSupabase,
  userId: string,
  draft: VendorProfileDraft,
  memo: IdentityMemo,
): Promise<SaveResult> {
  const db = remote(client);

  const { data, error } = await db
    .from('vendor_profiles')
    .upsert(draftToRow(draft, userId), { onConflict: 'user_id' })
    .select('id')
    .single();
  if (error) {
    return { ok: false, error: saveProblem(error.message) };
  }
  const profileId = z.object({ id: z.string() }).safeParse(data);
  if (!profileId.success) {
    return { ok: false, error: 'Could not save. Check your connection and retry.' };
  }

  const accountNumber = draft.payout.accountNumber;
  if (draft.payout.bankName.trim() && /^\d{10}$/.test(accountNumber)) {
    const { error: payoutError } = await db.from('vendor_payout_details').upsert(
      {
        vendor_profile_id: profileId.data.id,
        bank_name: draft.payout.bankName.trim(),
        account_name: draft.payout.accountName.trim() || null,
        account_number_last4: accountNumber.slice(-4),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'vendor_profile_id' },
    );
    if (payoutError) {
      return { ok: false, error: 'Could not save your bank details. Retry.' };
    }
  }

  let idLast4: string | null = null;
  const number = draft.ninOrBvn;
  if (/^\d{11}$/.test(number)) {
    const fingerprint = `${draft.idKind}:${number}`;
    if (memo.sent !== fingerprint) {
      const { error: identityError } = await db.rpc('save_vendor_identity_number', {
        p_kind: draft.idKind,
        p_number: number,
      });
      if (identityError) {
        return { ok: false, error: 'Could not save your ID number. Retry.' };
      }
      memo.sent = fingerprint;
    }
    idLast4 = number.slice(-4);
  }

  let guarantorLast4: string | null = null;
  const guarantorPrint = guarantorFingerprint(draft);
  if (guarantorPrint && memo.guarantorSent !== guarantorPrint) {
    const phone = normalizePhoneE164(draft.guarantorPhone);
    const { error: guarantorError } = await db.rpc('save_vendor_guarantor', {
      p_name: draft.guarantorName.trim(),
      p_relationship: draft.guarantorRelationship.trim(),
      p_phone: phone,
    });
    if (guarantorError) {
      return { ok: false, error: 'Could not save your guarantor. Retry.' };
    }
    memo.guarantorSent = guarantorPrint;
    guarantorLast4 = phone ? phone.slice(-4) : null;
  }

  return { ok: true, idLast4, guarantorLast4, profileId: profileId.data.id };
}

const presenceRowsSchema = z.array(
  z.object({
    category_slug: z.string(),
    service_slug: z.string().optional(),
    presence_checks: z.boolean().nullable(),
  }),
);

/** The admin switches for presence checks. Falls back to the seeded values if the server cannot be read. */
export async function loadPresenceRules(client: AskAlertSupabase): Promise<PresenceRules> {
  const db = remote(client);
  const [categories, services] = await Promise.all([
    db.from('catalog_category_rules').select('category_slug, presence_checks'),
    db.from('catalog_service_rules').select('category_slug, service_slug, presence_checks'),
  ]);
  const parsedCategories = presenceRowsSchema.safeParse(categories.data);
  const parsedServices = presenceRowsSchema.safeParse(services.data);
  if (categories.error || services.error || !parsedCategories.success || !parsedServices.success) {
    return DEFAULT_PRESENCE_RULES;
  }
  return presenceRulesFromRows(parsedCategories.data, parsedServices.data);
}

const IDENTITY_CHECK_SETTING_KEY = 'verification.identity_check_enabled';
const identityCheckSettingSchema = z.object({ enabled: z.boolean() });

/**
 * The identity check switch (Settings, super admin). Anyone can read it.
 * Off when it cannot be read, so the camera step stays required.
 */
export async function loadIdentityCheckOn(client: AskAlertSupabase): Promise<boolean> {
  const { data, error } = await remote(client)
    .from('app_settings')
    .select('value')
    .eq('key', IDENTITY_CHECK_SETTING_KEY)
    .maybeSingle();
  if (error) {
    return false;
  }
  const parsed = identityCheckSettingSchema.safeParse((data as { value?: unknown } | null)?.value);
  return parsed.success ? parsed.data.enabled : false;
}

export type SubmitResult = { ok: true } | { ok: false; error: string };

export async function submitRemoteVendor(client: AskAlertSupabase): Promise<SubmitResult> {
  const { error } = await remote(client).rpc('submit_vendor_profile');
  if (error) {
    return { ok: false, error: describeSubmitError(error.message, MISSING_LABEL_CONTEXT) };
  }
  return { ok: true };
}
