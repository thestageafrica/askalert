import type { SupabaseClient } from '@supabase/supabase-js';
import type { AskAlertSupabase } from '@askalert/db';
import { z } from 'zod';
import type { AppRequest, InvolvementMode, Quote, RequestStatus } from './types';

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

const remoteQuoteSchema = z.object({
  id: z.string(),
  offer_id: z.string().nullable().optional(),
  vendor_profile_id: z.string(),
  vendor_name: z.string(),
  verification_tiers: z.array(z.string()).default([]),
  kind: z.enum(['instant', 'rate_card', 'custom', 'inspection_offer']).default('custom'),
  amount_minor: z.number().int().nonnegative(),
  currency: z.string().default('NGN'),
  breakdown: z.record(z.string(), z.unknown()).default({}),
  message: z.string().default(''),
  status: z.string(),
  revision: z.number().int().optional(),
  valid_until: z.string().nullable().optional(),
  created_by_channel: z.string().optional(),
  created_at: z.string(),
});

const remoteOfferSchema = z.object({
  id: z.string(),
  vendor_profile_id: z.string(),
  vendor_name: z.string(),
  verification_tiers: z.array(z.string()).default([]),
  amount_minor: z.number().int().nonnegative(),
  currency: z.string().default('NGN'),
  message: z.string().default(''),
  status: z.string(),
  rank_reason: z.string().nullable().optional(),
  created_at: z.string(),
});

const remoteBookingSchema = z
  .object({
    id: z.string(),
    offer_id: z.string(),
    vendor_profile_id: z.string(),
    vendor_name: z.string(),
    status: z.string(),
    total_minor: z.number().int().nonnegative(),
    currency: z.string().default('NGN'),
    created_at: z.string(),
  })
  .nullable()
  .optional();

export const remoteBuyerRequestSchema = z.object({
  id: z.string(),
  request_ref: z.string().nullable().optional(),
  category_slug: z.string(),
  area_slug: z.string(),
  need_payload: z.record(z.string(), z.unknown()).default({}),
  budget_min_minor: z.number().int().nullable().optional(),
  budget_max_minor: z.number().int().nullable().optional(),
  currency: z.string().default('NGN'),
  status: z.string(),
  lifecycle: z.string().nullable().optional(),
  mission_id: z.string().nullable().optional(),
  mission_status: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
  offers: z.array(remoteOfferSchema).default([]),
  quotes: z.array(remoteQuoteSchema).default([]),
  booking: remoteBookingSchema,
});

export type RemoteBuyerRequest = z.infer<typeof remoteBuyerRequestSchema>;

export const savedVendorRowSchema = z.object({
  id: z.string(),
  vendor_profile_id: z.string(),
  created_at: z.string(),
  vendor: z
    .object({
      id: z.string(),
      display_name: z.string(),
      business_name: z.string().nullable().optional(),
      category_slugs: z.array(z.string()).default([]),
      area_slugs: z.array(z.string()).default([]),
      verification_tiers: z.array(z.string()).default([]),
    })
    .nullable()
    .optional(),
});
export type SavedVendorRow = z.infer<typeof savedVendorRowSchema>;

export const buyerPaymentRowSchema = z.object({
  id: z.string(),
  purpose: z.string(),
  amount_minor: z.number().int().nonnegative(),
  currency: z.string().default('NGN'),
  status: z.string(),
  receipt_number: z.string().nullable().optional(),
  description: z.string().default(''),
  paid_at: z.string().nullable().optional(),
  created_at: z.string(),
});
export type BuyerPaymentRow = z.infer<typeof buyerPaymentRowSchema>;

export const buyerClaimRowSchema = z.object({
  id: z.string(),
  request_id: z.string().nullable().optional(),
  booking_id: z.string().nullable().optional(),
  kind: z.enum(['dispute', 'warranty_fault_returned', 'no_show', 'quality']),
  status: z.enum(['open', 'under_review', 'resolved', 'closed']),
  summary: z.string(),
  resolution_note: z.string().nullable().optional(),
  created_at: z.string(),
});
export type BuyerClaimRow = z.infer<typeof buyerClaimRowSchema>;

export const supportTicketRowSchema = z.object({
  id: z.string(),
  category: z.enum(['general', 'request', 'payment', 'vendor', 'account']),
  subject: z.string(),
  message: z.string(),
  status: z.enum(['open', 'in_progress', 'resolved', 'closed']),
  created_at: z.string(),
});
export type SupportTicketRow = z.infer<typeof supportTicketRowSchema>;

export const createClaimInputSchema = z.object({
  kind: z.enum(['dispute', 'warranty_fault_returned', 'no_show', 'quality']),
  summary: z
    .string()
    .trim()
    .min(10, 'Tell us what happened (at least 10 characters).')
    .max(2000, 'Keep the summary under 2000 characters.'),
  requestId: z.string().uuid().nullable().optional(),
});

export const createSupportTicketInputSchema = z.object({
  category: z.enum(['general', 'request', 'payment', 'vendor', 'account']),
  subject: z.string().trim().min(3, 'Add a short subject.').max(160),
  message: z
    .string()
    .trim()
    .min(10, 'Write at least 10 characters so our team can help.')
    .max(2000),
});

function mapStatus(
  reqStatus: string,
  missionStatus: string | null | undefined,
  lifecycle: string | null | undefined,
  hasOffers: boolean,
): RequestStatus {
  if (
    lifecycle === 'BOOKED' ||
    lifecycle === 'IN_PROGRESS' ||
    lifecycle === 'COMPLETED' ||
    lifecycle === 'CLOSED' ||
    missionStatus === 'BOOKED' ||
    reqStatus === 'closed'
  ) {
    return 'booked';
  }
  if (
    hasOffers ||
    lifecycle === 'SHORTLISTED' ||
    lifecycle === 'NEGOTIATING' ||
    lifecycle === 'AWAITING_BUYER' ||
    missionStatus === 'AWAITING_USER' ||
    missionStatus === 'RANKING'
  ) {
    return 'quotes_ready';
  }
  if (
    lifecycle === 'OUTREACH' ||
    lifecycle === 'COLLECTING' ||
    missionStatus === 'OUTREACH' ||
    missionStatus === 'COLLECTING'
  ) {
    return 'asking';
  }
  return 'searching';
}

function readInvolvement(payload: Record<string, unknown>): InvolvementMode {
  const v = payload.involvement;
  if (v === 'match' || v === 'relay' || v === 'assist' || v === 'autopilot') {
    return v;
  }
  return 'assist';
}

export function remoteRequestToAppRequest(row: RemoteBuyerRequest): AppRequest {
  const payload = row.need_payload ?? {};
  const title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim()
      : `${row.category_slug.replace(/-/g, ' ')} request`;
  const categoryName =
    typeof payload.categoryName === 'string' && payload.categoryName.trim()
      ? payload.categoryName.trim()
      : row.category_slug.replace(/-/g, ' ');

  const quoteRows = row.quotes.length > 0 ? row.quotes : row.offers.map((offer) => ({
    id: offer.id,
    vendor_profile_id: offer.vendor_profile_id,
    vendor_name: offer.vendor_name,
    verification_tiers: offer.verification_tiers,
    kind: 'custom' as const,
    amount_minor: offer.amount_minor,
    currency: offer.currency,
    breakdown: {},
    message: offer.message,
    status: offer.status,
    created_at: offer.created_at,
  }));

  const quotes: Quote[] = quoteRows.map((quote, idx) => ({
    id: quote.id,
    vendorAlias: quote.vendor_name,
    verified:
      quote.verification_tiers.includes('id') || quote.verification_tiers.includes('business'),
    priceMinor: quote.amount_minor,
    availability: 'Available for your date',
    rating: 4.8,
    reason: quote.message || 'Matched to your request.',
    recommended: idx === 0,
    kind: quote.kind === 'inspection_offer' ? 'inspection' : 'price',
  }));

  return {
    id: row.id,
    categorySlug: row.category_slug,
    categoryName,
    title,
    status: mapStatus(row.status, row.mission_status, row.lifecycle, quotes.length > 0),
    involvement: readInvolvement(payload),
    answers:
      typeof payload.answers === 'object' && payload.answers !== null
        ? (payload.answers as Record<string, unknown>)
        : {},
    payload:
      typeof payload.structured === 'object' && payload.structured !== null
        ? (payload.structured as AppRequest['payload'])
        : undefined,
    createdAt: row.created_at,
    quotes,
    chatId: `chat_${row.id}`,
  };
}

export async function listRemoteBuyerRequests(
  client: AskAlertSupabase,
): Promise<{ ok: true; requests: AppRequest[] } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('buyer_list_requests');
  if (error) {
    return { ok: false, error: 'Could not load your requests right now.' };
  }
  const parsed = z.array(remoteBuyerRequestSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'Your requests came back in an unexpected format.' };
  }
  return { ok: true, requests: parsed.data.map(remoteRequestToAppRequest) };
}

export async function createRemoteBuyerRequest(
  client: AskAlertSupabase,
  input: {
    categorySlug: string;
    categoryName: string;
    title: string;
    areaSlug: string;
    involvement: InvolvementMode;
    answers: Record<string, unknown>;
    payload?: AppRequest['payload'];
  },
): Promise<{ ok: true; requestId: string; requestRef: string } | { ok: false; error: string }> {
  const structured = input.payload
    ? {
        ...input.payload,
        categorySlug: input.categorySlug,
        locationSlug: input.payload.location?.locationSlug || input.areaSlug || 'lagos:lekki',
        typeSlug: input.payload.typeSlug,
        items: input.payload.items.map((item) => ({
          serviceSlug: item.serviceSlug,
          quantity: item.quantity,
          attributes: item.attributes,
        })),
        startDate: input.payload.startDate,
        endDate: input.payload.endDate,
        startTime: input.payload.startTime,
        venueText: input.payload.location?.venueText,
        budgetMinMinor: input.payload.budgetMinMinor,
        budgetMaxMinor: input.payload.budgetMaxMinor,
        involvement: input.involvement,
      }
    : undefined;

  const { data, error } = await remote(client).rpc('buyer_create_request', {
    p_category_slug: input.categorySlug,
    p_area_slug: input.areaSlug || input.payload?.location.locationSlug || 'lagos:lekki',
    p_need_payload: {
      title: input.title,
      categoryName: input.categoryName,
      involvement: input.involvement,
      answers: input.answers,
      ...(structured ? { structured } : {}),
    },
    p_budget_min_minor: input.payload?.budgetMinMinor ?? null,
    p_budget_max_minor: input.payload?.budgetMaxMinor ?? null,
  });
  if (error) {
    if (error.message.includes('plan_limit_reached')) {
      return { ok: false, error: 'You have used all requests for this month. Top up or get Starter.' };
    }
    if (error.message.includes('too_many_requests')) {
      return { ok: false, error: 'Too many asks just now. Please wait a bit and try again.' };
    }
    if (error.message.includes('items_required')) {
      return { ok: false, error: 'Add at least one service to your ask.' };
    }
    return { ok: false, error: 'Could not send your request. Please try again.' };
  }
  const parsed = z
    .object({ request_id: z.string(), request_ref: z.string() })
    .safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Request saved, but confirmation could not be read.' };
  }
  return { ok: true, requestId: parsed.data.request_id, requestRef: parsed.data.request_ref };
}

export async function getRemoteBuyerRequest(
  client: AskAlertSupabase,
  requestId: string,
): Promise<{ ok: true; request: AppRequest } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('buyer_get_request', {
    p_request_id: requestId,
  });
  if (error) {
    if (error.message.includes('not_found')) {
      return { ok: false, error: 'That request was not found.' };
    }
    return { ok: false, error: 'Could not load this request right now.' };
  }
  const parsed = remoteBuyerRequestSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'This request came back in an unexpected format.' };
  }
  return { ok: true, request: remoteRequestToAppRequest(parsed.data) };
}

const buyerTimelineSchema = z.object({
  request_id: z.string(),
  lifecycle: z.string(),
  parked: z.boolean(),
  muted: z.boolean(),
  events: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      channel: z.string().nullable().optional(),
      created_at: z.string(),
      label: z.string(),
    }),
  ),
  now: z.object({
    headline: z.string(),
    expectation: z.string(),
    next_action: z.string(),
    next_action_kind: z.string(),
  }),
});

export type BuyerRequestTimeline = z.infer<typeof buyerTimelineSchema>;

export async function getRemoteBuyerTimeline(
  client: AskAlertSupabase,
  requestId: string,
): Promise<{ ok: true; timeline: BuyerRequestTimeline } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('buyer_list_request_timeline', {
    p_request_id: requestId,
  });
  if (error) {
    return { ok: false, error: 'Could not load the timeline right now.' };
  }
  const parsed = buyerTimelineSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Timeline came back in an unexpected format.' };
  }
  return { ok: true, timeline: parsed.data };
}

export async function reopenRemoteBuyerRequest(
  client: AskAlertSupabase,
  requestId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('buyer_reopen_request', {
    p_request_id: requestId,
  });
  if (error) {
    return { ok: false, error: 'Could not reopen this request.' };
  }
  return { ok: true };
}

export async function muteRemoteBuyerRequest(
  client: AskAlertSupabase,
  requestId: string,
  muted: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('buyer_mute_request', {
    p_request_id: requestId,
    p_muted: muted,
  });
  if (error) {
    return { ok: false, error: 'Could not update mute settings.' };
  }
  return { ok: true };
}

export async function editRemoteBuyerRequest(
  client: AskAlertSupabase,
  requestId: string,
  patch: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('buyer_edit_request', {
    p_request_id: requestId,
    p_patch: patch,
  });
  if (error) {
    if (error.message.includes('edit_after_quotes')) {
      return { ok: false, error: 'This ask already has quotes, so it cannot be edited.' };
    }
    if (error.message.includes('edit_not_allowed')) {
      return { ok: false, error: 'This ask can no longer be edited.' };
    }
    return { ok: false, error: 'Could not update this request.' };
  }
  return { ok: true };
}

export async function acceptRemoteBuyerQuote(
  client: AskAlertSupabase,
  quoteId: string,
): Promise<
  | { ok: true; bookingId: string | null; totalMinor: number }
  | { ok: false; error: string }
> {
  const { data, error } = await remote(client).rpc('buyer_accept_quote', {
    p_quote_id: quoteId,
  });
  if (error) {
    if (error.message.includes('already_booked') || error.message.includes('quote_not_acceptable')) {
      return { ok: false, error: 'This quote is no longer available.' };
    }
    return { ok: false, error: 'Could not accept this quote right now.' };
  }
  const parsed = z
    .object({
      booking_id: z.string().uuid().nullable().optional(),
      total_minor: z.number().int(),
    })
    .safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Quote accepted, but confirmation could not be read.' };
  }
  return {
    ok: true,
    bookingId: parsed.data.booking_id ?? null,
    totalMinor: parsed.data.total_minor,
  };
}

export async function checkoutRemoteBuyerQuote(
  client: AskAlertSupabase,
  quoteId: string,
): Promise<
  | {
      ok: true;
      bookingId: string | null;
      paymentId: string | null;
      checkoutUrl: string | null;
      sandbox: boolean;
      totalMinor: number;
    }
  | { ok: false; error: string }
> {
  const idempotencyKey =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? `checkout:${quoteId}:${crypto.randomUUID()}`
      : `checkout:${quoteId}:${Date.now()}`;
  const { data, error } = await remote(client).rpc('buyer_checkout_quote', {
    p_quote_id: quoteId,
    p_idempotency_key: idempotencyKey,
  });
  if (error) {
    if (error.message.includes('already_booked') || error.message.includes('quote_not_acceptable')) {
      return { ok: false, error: 'This quote is no longer available.' };
    }
    return { ok: false, error: 'Could not start checkout right now.' };
  }
  const parsed = z
    .object({
      booking_id: z.string().uuid().nullable().optional(),
      total_minor: z.number().int().optional(),
      payment: z
        .object({
          payment_id: z.string().uuid(),
          checkout_url: z.string().nullable().optional(),
          sandbox: z.boolean().optional(),
          amount_minor: z.number().int().optional(),
        })
        .nullable()
        .optional(),
    })
    .safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Checkout started, but the reply could not be read.' };
  }
  return {
    ok: true,
    bookingId: parsed.data.booking_id ?? null,
    paymentId: parsed.data.payment?.payment_id ?? null,
    checkoutUrl: parsed.data.payment?.checkout_url ?? null,
    sandbox: parsed.data.payment?.sandbox ?? true,
    totalMinor: parsed.data.payment?.amount_minor ?? parsed.data.total_minor ?? 0,
  };
}

export async function sandboxCompleteRemotePayment(
  client: AskAlertSupabase,
  paymentId: string,
): Promise<{ ok: true; bookingId: string | null } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('buyer_sandbox_complete_payment', {
    p_payment_id: paymentId,
  });
  if (error) {
    if (error.message.includes('sandbox_disabled')) {
      return { ok: false, error: 'Sandbox checkout is off. Use Flutterwave hosted checkout.' };
    }
    return { ok: false, error: 'Could not confirm this payment.' };
  }
  const parsed = z
    .object({
      ok: z.boolean().optional(),
      booking_id: z.string().uuid().nullable().optional(),
      status: z.string().optional(),
    })
    .safeParse(data);
  if (!parsed.success || parsed.data.ok === false) {
    return { ok: false, error: 'Payment could not be verified.' };
  }
  return { ok: true, bookingId: parsed.data.booking_id ?? null };
}

export async function cancelRemoteBuyerRequest(
  client: AskAlertSupabase,
  requestId: string,
  reason = '',
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('buyer_cancel_request', {
    p_request_id: requestId,
    p_reason: reason,
  });
  if (error) {
    if (error.message.includes('already_booked')) {
      return { ok: false, error: 'This request is already booked and cannot be cancelled here.' };
    }
    return { ok: false, error: 'Could not cancel this request.' };
  }
  return { ok: true };
}

export async function listSavedVendors(
  client: AskAlertSupabase,
): Promise<{ ok: true; items: SavedVendorRow[] } | { ok: false; error: string }> {
  const { data, error } = await remote(client)
    .from('saved_vendors')
    .select(
      'id, vendor_profile_id, created_at, vendor:vendor_profiles(id, display_name, business_name, category_slugs, area_slugs, verification_tiers)',
    )
    .order('created_at', { ascending: false });
  if (error) {
    return { ok: false, error: 'Could not load saved vendors.' };
  }
  const parsed = z.array(savedVendorRowSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'Saved vendors could not be read.' };
  }
  return { ok: true, items: parsed.data };
}

export async function removeSavedVendor(
  client: AskAlertSupabase,
  savedId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).from('saved_vendors').delete().eq('id', savedId);
  if (error) {
    return { ok: false, error: 'Could not remove that vendor.' };
  }
  return { ok: true };
}

export async function listBuyerPayments(
  client: AskAlertSupabase,
): Promise<{ ok: true; items: BuyerPaymentRow[] } | { ok: false; error: string }> {
  const { data, error } = await remote(client)
    .from('payments')
    .select('id, purpose, amount_minor, currency, status, receipt_number, description, paid_at, created_at')
    .order('created_at', { ascending: false });
  if (error) {
    return { ok: false, error: 'Could not load your receipts.' };
  }
  const parsed = z.array(buyerPaymentRowSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'Receipts could not be read.' };
  }
  return { ok: true, items: parsed.data };
}

export async function listBuyerClaims(
  client: AskAlertSupabase,
): Promise<{ ok: true; items: BuyerClaimRow[] } | { ok: false; error: string }> {
  const { data, error } = await remote(client)
    .from('claims')
    .select('id, request_id, booking_id, kind, status, summary, resolution_note, created_at')
    .order('created_at', { ascending: false });
  if (error) {
    return { ok: false, error: 'Could not load your claims.' };
  }
  const parsed = z.array(buyerClaimRowSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'Claims could not be read.' };
  }
  return { ok: true, items: parsed.data };
}

export async function createBuyerClaim(
  client: AskAlertSupabase,
  userId: string,
  input: z.infer<typeof createClaimInputSchema>,
): Promise<{ ok: true; item: BuyerClaimRow } | { ok: false; error: string }> {
  const checked = createClaimInputSchema.safeParse(input);
  if (!checked.success) {
    return { ok: false, error: checked.error.issues[0]?.message ?? 'Check your claim details.' };
  }
  const { data, error } = await remote(client)
    .from('claims')
    .insert({
      buyer_user_id: userId,
      request_id: checked.data.requestId ?? null,
      kind: checked.data.kind,
      summary: checked.data.summary,
    })
    .select('id, request_id, booking_id, kind, status, summary, resolution_note, created_at')
    .single();
  if (error) {
    return { ok: false, error: 'Could not open your claim. Please try again.' };
  }
  const parsed = buyerClaimRowSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Claim opened, but could not be read back.' };
  }
  return { ok: true, item: parsed.data };
}

export async function listSupportTickets(
  client: AskAlertSupabase,
): Promise<{ ok: true; items: SupportTicketRow[] } | { ok: false; error: string }> {
  const { data, error } = await remote(client)
    .from('support_tickets')
    .select('id, category, subject, message, status, created_at')
    .order('created_at', { ascending: false });
  if (error) {
    return { ok: false, error: 'Could not load your support messages.' };
  }
  const parsed = z.array(supportTicketRowSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'Support messages could not be read.' };
  }
  return { ok: true, items: parsed.data };
}

export async function createSupportTicket(
  client: AskAlertSupabase,
  userId: string,
  input: z.infer<typeof createSupportTicketInputSchema>,
): Promise<{ ok: true; item: SupportTicketRow } | { ok: false; error: string }> {
  const checked = createSupportTicketInputSchema.safeParse(input);
  if (!checked.success) {
    return { ok: false, error: checked.error.issues[0]?.message ?? 'Check your message.' };
  }
  const { data, error } = await remote(client)
    .from('support_tickets')
    .insert({
      user_id: userId,
      category: checked.data.category,
      subject: checked.data.subject,
      message: checked.data.message,
    })
    .select('id, category, subject, message, status, created_at')
    .single();
  if (error) {
    return { ok: false, error: 'Could not send your message. Please try again.' };
  }
  const parsed = supportTicketRowSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Message sent, but could not be read back.' };
  }
  return { ok: true, item: parsed.data };
}
