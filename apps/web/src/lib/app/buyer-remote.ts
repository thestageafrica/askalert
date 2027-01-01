import { categoryLabel, readableTitle } from '../readable';
import { titleFromSlug } from '@askalert/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AskAlertSupabase } from '@askalert/db';
import { z } from 'zod';
import type { AppRequest, AppRequestDetail, InvolvementMode, Quote, RequestStatus } from './types';
import { NO_PAYMENT_FAILURE, describeCheckoutFailure, type CheckoutFailure } from './checkout-start';
import { CONFIRM_JOB } from '../wording/confirm-job';
import { linkProblem, rpcAfterLinkCheck } from './link-check';

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

const remoteQuoteSchema = z.object({
  id: z.string(),
  offer_id: z.string().nullable().optional(),
  vendor_profile_id: z.string(),
  vendor_name: z.string(),
  verification_tiers: z.array(z.string()).default([]),
  badges: z.array(z.string()).optional(),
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
  rating: z.number().nullable().optional(),
  rating_count: z.number().int().nonnegative().optional(),
  response_time_minutes: z.number().int().nullable().optional(),
  recommended: z.boolean().optional(),
  slot_label: z.string().nullable().optional(),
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
    offer_id: z.string().nullable().optional(),
    quote_id: z.string().nullable().optional(),
    vendor_profile_id: z.string(),
    vendor_name: z.string(),
    status: z.string(),
    total_minor: z.number().int().nonnegative(),
    currency: z.string().default('NGN'),
    scheduled_at: z.string().nullable().optional(),
    started_at: z.string().nullable().optional(),
    completed_at: z.string().nullable().optional(),
    buyer_confirmed_at: z.string().nullable().optional(),
    can_confirm: z.boolean().optional(),
    state_version: z.number().int().nullable().optional(),
    warranty_ends_at: z.string().nullable().optional(),
    slot_label: z.string().nullable().optional(),
    has_review: z.boolean().optional(),
    created_at: z.string(),
  })
  .nullable()
  .optional();

const remoteInspectionBookingSchema = z
  .object({
    id: z.string(),
    quote_id: z.string().nullable().optional(),
    state: z.string(),
    fee_minor: z.number().int().nonnegative(),
    check_in_code: z.string().nullable().optional(),
    scheduled_at: z.string().nullable().optional(),
    fee_paid_at: z.string().nullable().optional(),
    has_review: z.boolean().optional(),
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
  under_review: z.boolean().optional(),
  dispute_result: z.string().nullable().optional(),
  inspection_booking: remoteInspectionBookingSchema,
});

export type RemoteBuyerRequest = z.infer<typeof remoteBuyerRequestSchema>;

export const buyerPaymentRowSchema = z.object({
  id: z.string(),
  purpose: z.string(),
  amount_minor: z.number().int().nonnegative(),
  /** Once paid: what was charged, processing fee included. */
  paid_total_minor: z.number().int().nonnegative().optional(),
  processing_fee_minor: z.number().int().nonnegative().optional(),
  currency: z.string().default('NGN'),
  status: z.string(),
  pay_number: z.string().nullable().optional(),
  receipt_number: z.string().nullable().optional(),
  description: z.string().default(''),
  paid_at: z.string().nullable().optional(),
  created_at: z.string(),
  invoice_number: z.string().nullable().optional(),
  request_id: z.string().nullable().optional(),
  request_ref: z.string().nullable().optional(),
  service_label: z.string().nullable().optional(),
  booking_id: z.string().nullable().optional(),
  /** Set when the invoice can no longer be paid: refunded, partly_refunded or booking_closed. */
  lock_reason: z.string().nullable().optional(),
  /** Whether it was bought as a buyer or as a vendor. Missing until migration 378 is applied. */
  side: z.enum(['buyer', 'vendor']).optional(),
});
export type BuyerPaymentRow = z.infer<typeof buyerPaymentRowSchema>;

function mapStatus(
  reqStatus: string,
  missionStatus: string | null | undefined,
  lifecycle: string | null | undefined,
  hasOffers: boolean,
  bookingStatus?: string | null,
): RequestStatus {
  // The booking is what says the job is finished; the request itself stays "booked". A cancelled one is finished too.
  if (
    ['completed', 'COMPLETED', 'WARRANTY', 'CLOSED'].includes(bookingStatus ?? '') ||
    lifecycle === 'COMPLETED' ||
    lifecycle === 'CANCELLED' ||
    lifecycle === 'EXPIRED' ||
    lifecycle === 'CLOSED'
  ) {
    return 'completed';
  }
  if (
    lifecycle === 'BOOKED' ||
    lifecycle === 'IN_PROGRESS' ||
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
  return 'match';
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * What the server stores under `structured` is not the shape the form sends: the area is a plain
 * `locationSlug` and the lines have no names. This gives every screen the one shape it expects.
 */
function fromStructured(raw: Record<string, unknown>, areaSlug: string): AppRequest['payload'] {
  const location = (raw.location ?? {}) as Record<string, unknown>;
  const items = (Array.isArray(raw.items) ? raw.items : []) as Array<Record<string, unknown>>;
  return {
    ...(raw as unknown as NonNullable<AppRequest['payload']>),
    typeSlug: str(raw.typeSlug),
    typeName: str(raw.typeName),
    items: items.map((item) => ({
      serviceSlug: str(item.serviceSlug),
      serviceName: str(item.serviceName),
      quantity: typeof item.quantity === 'number' ? item.quantity : 1,
      attributes: (item.attributes ?? {}) as Record<string, string | number | boolean>,
    })),
    attributes: (raw.attributes ?? {}) as Record<string, string | number | boolean>,
    startDate: str(raw.startDate),
    location: {
      stateSlug: str(location.stateSlug) || str(raw.stateSlug),
      locationSlug: str(location.locationSlug) || str(raw.locationSlug) || areaSlug,
      venueText: str(location.venueText) || str(raw.venueText) || undefined,
    },
  };
}

function endingOf(row: RemoteBuyerRequest): AppRequest['ended'] {
  if (row.under_review === true) return undefined;
  if (row.lifecycle === 'CANCELLED') return row.dispute_result === 'refunded' ? 'refunded' : 'cancelled';
  return row.lifecycle === 'EXPIRED' ? 'expired' : undefined;
}

export function remoteRequestToAppRequest(row: RemoteBuyerRequest): AppRequest {
  const payload = row.need_payload ?? {};
  const categoryName = categoryLabel(row.category_slug, str(payload.categoryName));
  const structured = (payload.structured ?? payload) as { items?: unknown };
  const title = readableTitle({
    title: str(payload.title),
    items: Array.isArray(structured.items) ? (structured.items as Array<{ serviceSlug?: string; serviceName?: string; quantity?: number }>) : [],
    summary: str(payload.summary),
    categorySlug: row.category_slug,
    categoryName,
  });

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

  const quotes: Quote[] = quoteRows.map((quote) => {
    const breakdownSlot =
      quote.breakdown &&
      typeof quote.breakdown === 'object' &&
      typeof (quote.breakdown as Record<string, unknown>).slotLabel === 'string'
        ? String((quote.breakdown as Record<string, unknown>).slotLabel)
        : null;
    const slot = ('slot_label' in quote ? quote.slot_label : null) || breakdownSlot;
    const validUntil =
      'valid_until' in quote && typeof quote.valid_until === 'string' ? quote.valid_until : null;
    const responseMins =
      'response_time_minutes' in quote && typeof quote.response_time_minutes === 'number'
        ? quote.response_time_minutes
        : null;
    const rating =
      'rating' in quote && typeof quote.rating === 'number' ? quote.rating : null;
    const badges =
      'badges' in quote && Array.isArray(quote.badges)
        ? quote.badges
        : quote.verification_tiers;
    const availabilityParts = [
      slot ? String(slot) : null,
      validUntil
        ? `Valid until ${new Date(validUntil).toLocaleString('en-NG', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })}`
        : null,
      responseMins != null
        ? `Replied in ${responseMins < 60 ? `${responseMins} min` : `${Math.round(responseMins / 60)} hr`}`
        : null,
    ].filter(Boolean);

    return {
      id: quote.id,
      vendorId: quote.vendor_profile_id,
      vendorAlias: quote.vendor_name,
      verified:
        quote.verification_tiers.includes('id') || quote.verification_tiers.includes('business'),
      priceMinor: quote.amount_minor,
      availability: availabilityParts.length > 0 ? availabilityParts.join(' · ') : 'Quoted for your ask',
      rating,
      ratingCount: 'rating_count' in quote ? Number(quote.rating_count ?? 0) : 0,
      reason: quote.message || 'Matched to your request.',
      recommended: 'recommended' in quote ? Boolean(quote.recommended) : false,
      kind: quote.kind === 'inspection_offer' ? 'inspection' : 'price',
      quoteKind: quote.kind,
      breakdown: quote.breakdown,
      revision: 'revision' in quote && typeof quote.revision === 'number' ? quote.revision : undefined,
      validUntil,
      badges,
      responseTimeMinutes: responseMins,
      earliestSlot: slot ? String(slot) : undefined,
    };
  });

  return {
    id: row.id,
    categorySlug: row.category_slug,
    categoryName,
    title,
    status: mapStatus(row.status, row.mission_status, row.lifecycle, quotes.length > 0, row.booking?.status),
    underReview: row.under_review === true,
    ended: endingOf(row),
    involvement: readInvolvement(payload),
    answers:
      typeof payload.answers === 'object' && payload.answers !== null
        ? (payload.answers as Record<string, unknown>)
        : {},
    payload:
      typeof payload.structured === 'object' && payload.structured !== null
        ? fromStructured(payload.structured as Record<string, unknown>, row.area_slug)
        : typeof payload.typeSlug === 'string' && Array.isArray(payload.items) && payload.items.length > 0
        ? (() => {
            const toTitle = titleFromSlug;
            const rawItems = payload.items as Array<{ serviceSlug: string; quantity: number; attributes?: Record<string, unknown> }>;
            return {
              catalogVersion: typeof payload.catalogVersion === 'number' ? payload.catalogVersion : 0,
              typeSlug: String(payload.typeSlug),
              typeName: toTitle(String(payload.typeSlug)),
              items: rawItems.map((item) => ({
                serviceSlug: String(item.serviceSlug),
                serviceName: toTitle(String(item.serviceSlug)),
                quantity: item.quantity ?? 1,
                attributes: (item.attributes ?? {}) as Record<string, string | number | boolean>,
              })),
              attributes: {},
              startDate: typeof payload.startDate === 'string' ? payload.startDate : '',
              location: {
                stateSlug: typeof payload.stateSlug === 'string' ? payload.stateSlug : '',
                locationSlug: typeof payload.locationSlug === 'string' ? payload.locationSlug : '',
              },
              budgetMinMinor: null,
              budgetMaxMinor: typeof payload.budgetMaxMinor === 'number' ? payload.budgetMaxMinor : null,
            } as AppRequest['payload'];
          })()
        : undefined,
    createdAt: row.created_at,
    quotes,
    chatId: `chat_${row.id}`,
    booking: row.booking
      ? {
          id: row.booking.id,
          status: row.booking.status,
          totalMinor: row.booking.total_minor,
          vendorName: row.booking.vendor_name,
          vendorId: row.booking.vendor_profile_id,
          scheduledAt: row.booking.scheduled_at,
          startedAt: row.booking.started_at,
          completedAt: row.booking.completed_at,
          buyerConfirmedAt: row.booking.buyer_confirmed_at,
          canConfirm: row.booking.can_confirm ?? false,
          stateVersion: row.booking.state_version,
          warrantyEndsAt: row.booking.warranty_ends_at,
          slotLabel: row.booking.slot_label,
          hasReview: row.booking.has_review ?? false,
        }
      : null,
    inspectionBooking: row.inspection_booking
      ? {
          id: row.inspection_booking.id,
          quoteId: row.inspection_booking.quote_id,
          state: row.inspection_booking.state,
          feeMinor: row.inspection_booking.fee_minor,
          checkInCode: row.inspection_booking.check_in_code,
          scheduledAt: row.inspection_booking.scheduled_at,
          feePaidAt: row.inspection_booking.fee_paid_at,
          hasReview: row.inspection_booking.has_review ?? false,
        }
      : null,
  };
}

const remoteRequestDetailSchema = z.object({
  id: z.string(),
  request_ref: z.string().nullable().optional(),
  status: z.string(),
  lifecycle: z.string().nullable().optional(),
  created_at: z.string(),
  title: z.string().default('Service not specified'),
  category: z.object({ slug: z.string(), name: z.string() }),
  type: z.object({ slug: z.string(), name: z.string() }).nullable().optional(),
  location: z.object({ area_slug: z.string(), area_name: z.string() }),
  budget_min_minor: z.number().int().nullable().optional(),
  budget_max_minor: z.number().int().nullable().optional(),
  currency: z.string().default('NGN'),
  services: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      quantity: z.number().int(),
      unit: z.string(),
      notes: z.string().nullable().optional(),
    }),
  ).default([]),
  start_date: z.string().nullable().optional(),
  start_time: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export async function getRemoteBuyerRequestDetail(
  client: AskAlertSupabase,
  requestId: string,
): Promise<{ ok: true; detail: AppRequestDetail } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('buyer_get_request_detail', {
    p_request_id: requestId,
  });
  if (error) {
    if ((error as { code?: string }).code === 'P0002') {
      return { ok: false, error: 'Request not found.' };
    }
    return { ok: false, error: 'Could not load request details right now.' };
  }
  const parsed = remoteRequestDetailSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Request details came back in an unexpected format.' };
  }
  const d = parsed.data;
  return {
    ok: true,
    detail: {
      id: d.id,
      requestRef: d.request_ref,
      status: d.status,
      lifecycle: d.lifecycle,
      createdAt: d.created_at,
      title: d.title,
      category: d.category,
      type: d.type ?? null,
      location: { areaSlug: d.location.area_slug, areaName: d.location.area_name },
      budgetMinMinor: d.budget_min_minor,
      budgetMaxMinor: d.budget_max_minor,
      currency: d.currency,
      services: d.services.map((s) => ({
        slug: s.slug,
        name: s.name,
        quantity: s.quantity,
        unit: s.unit,
        notes: s.notes,
      })),
      startDate: d.start_date,
      startTime: d.start_time,
      notes: d.notes,
    },
  };
}

const stageRowsSchema = z.array(z.object({ id: z.string(), current_stage: z.string().nullable(), visit_scheduled_at: z.string().nullable() }));

/**
 * The list does not say where a booking stands or when the visit is. The buyer may read their own bookings, so one small read adds both.
 * Without an answer the bookings show what the list alone says.
 */
async function withStages(client: AskAlertSupabase, userId: string | undefined, requests: AppRequest[]): Promise<AppRequest[]> {
  if (!userId || !requests.some((r) => r.booking)) return requests;
  const { data } = await remote(client).from('bookings').select('id,current_stage,visit_scheduled_at').eq('buyer_user_id', userId);
  const rows = stageRowsSchema.safeParse(data);
  if (!rows.success) return requests;
  const byId = new Map(rows.data.map((row) => [row.id, row]));
  return requests.map((r) => {
    const row = r.booking ? byId.get(r.booking.id) : undefined;
    return r.booking && row ? { ...r, booking: { ...r.booking, stage: row.current_stage, visitAt: row.visit_scheduled_at } } : r;
  });
}

export async function listRemoteBuyerRequests(
  client: AskAlertSupabase,
  userId?: string,
): Promise<{ ok: true; requests: AppRequest[] } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('buyer_list_requests');
  if (error) {
    return { ok: false, error: 'Could not load your requests right now.' };
  }
  const parsed = z.array(remoteBuyerRequestSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'Your requests came back in an unexpected format.' };
  }
  return { ok: true, requests: await withStages(client, userId, parsed.data.map(remoteRequestToAppRequest)) };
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
          serviceName: item.serviceName,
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
      return { ok: false, error: 'You have used your requests. Top up or upgrade to carry on.' };
    }
    if (error.message.includes('too_many_requests')) {
      return { ok: false, error: 'Too many asks just now. Please wait a bit and try again.' };
    }
    if (error.message.includes('vendor_not_open')) {
      return { ok: false, error: 'This vendor is not taking requests right now. You can still send it to other vendors.' };
    }
    if (error.message.includes('vendor_other_service')) {
      return { ok: false, error: 'This vendor does not do that service. Choose another service, or tap Change to ask other vendors.' };
    }
    if (error.message.includes('vendor_other_area')) {
      return { ok: false, error: 'This vendor does not work in that area. Choose another area, or tap Change to ask other vendors.' };
    }
    if (error.message.includes('blocked_for_now')) {
      return { ok: false, error: 'We cannot take a new request right now. If this looks wrong, contact support from your account menu.' };
    }
    if (error.message.includes('mode_not_available')) {
      return { ok: false, error: 'That option is not available right now. Choose Match or Relay.' };
    }
    if (error.message.includes('items_required')) {
      return { ok: false, error: 'Add at least one service to your ask.' };
    }
    // Only the error code is shown (never the message), so support can tell what refused it.
    return { ok: false, error: `Could not send your request. Please try again.${error.code ? ` (code ${error.code})` : ''}` };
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
    if (error.message.includes('request_ended')) return { ok: false, error: 'This request has ended. You can send it again.' };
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
  /** The share released when the job starts. Zero is an ordinary payment. */
  startPct = 0,
): Promise<
  | {
      ok: true;
      bookingId: string | null;
      paymentId: string | null;
      checkoutUrl: string | null;
      sandbox: boolean;
      totalMinor: number;
    }
  | { ok: false; error: string; failure: CheckoutFailure }
> {
  const idempotencyKey =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? `checkout:${quoteId}:${crypto.randomUUID()}`
      : `checkout:${quoteId}:${Date.now()}`;
  const { data, error } = await rpcAfterLinkCheck(client, 'buyer_checkout_quote', {
    p_quote_id: quoteId,
    p_idempotency_key: idempotencyKey,
    // Left out at zero, so the call also works before migration 498 is applied.
    ...(startPct > 0 ? { p_start_pct: startPct } : {}),
  });
  if (error) {
    const failure = describeCheckoutFailure(error.message);
    return { ok: false, error: failure.text, failure };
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
    return { ok: false, error: 'Checkout started, but the reply could not be read. Tap Continue payment.', failure: NO_PAYMENT_FAILURE };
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

/** One person can buy as a buyer and as a vendor. Each invoice belongs to one side only. */
export function paymentsForSide(items: BuyerPaymentRow[], side: 'buyer' | 'vendor'): BuyerPaymentRow[] {
  return items.filter((p) => (p.side ?? (p.purpose === 'vendor_pro' ? 'vendor' : 'buyer')) === side);
}

export async function listBuyerPayments(
  client: AskAlertSupabase,
  side: 'buyer' | 'vendor',
): Promise<{ ok: true; items: BuyerPaymentRow[] } | { ok: false; error: string }> {
  // A function that filters on the signed-in buyer, so a vendor never sees buyers' payments here.
  const { data, error } = await remote(client).rpc('buyer_list_payments');
  if (error) {
    return { ok: false, error: 'Could not load your receipts.' };
  }
  const parsed = z.array(buyerPaymentRowSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'Receipts could not be read.' };
  }
  return { ok: true, items: paymentsForSide(parsed.data, side) };
}

/** The same server step as the booking panel's button, so the booking moves on properly. */
export async function confirmRemoteBuyerJobDone(
  client: AskAlertSupabase,
  booking: { id: string; stateVersion?: number | null },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('booking_buyer_confirm_job_done', {
    p_booking_id: booking.id,
    p_state_version: booking.stateVersion ?? 0,
  });
  if (!error) return { ok: true };
  return { ok: false, error: /stale_state|wrong_stage|terminal_stage/.test(error.message) ? CONFIRM_JOB.changed : CONFIRM_JOB.failed };
}

const inspectionRowSchema = z.object({
  id: z.string().uuid(),
  request_id: z.string().uuid().nullable().optional(),
  quote_id: z.string().uuid().nullable().optional(),
  vendor_profile_id: z.string().uuid().optional(),
  vendor_name: z.string().optional(),
  state: z.string(),
  fee_minor: z.number().int(),
  currency: z.string().default('NGN'),
  check_in_code: z.string().nullable().optional(),
  scheduled_at: z.string().nullable().optional(),
  fee_paid_at: z.string().nullable().optional(),
  quote: z.record(z.string(), z.unknown()).nullable().optional(),
  split: z.record(z.string(), z.unknown()).nullable().optional(),
  warranty_remedy: z.string().nullable().optional(),
  credit_valid_days: z.number().int().optional(),
  has_review: z.boolean().optional(),
});

export type RemoteInspectionBooking = z.infer<typeof inspectionRowSchema>;

export async function getRemoteInspectionForQuote(
  client: AskAlertSupabase,
  quoteId: string,
): Promise<{ ok: true; booking: RemoteInspectionBooking | null } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('buyer_get_inspection_for_quote', {
    p_quote_id: quoteId,
  });
  if (error) {
    return { ok: false, error: 'Could not load this inspection.' };
  }
  if (data == null) {
    return { ok: true, booking: null };
  }
  const parsed = inspectionRowSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Inspection came back in an unexpected format.' };
  }
  return { ok: true, booking: parsed.data };
}

export async function applyRemoteInspectionEvent(
  client: AskAlertSupabase,
  inspectionBookingId: string,
  eventType: string,
  eventId: string,
  payload: Record<string, unknown> = {},
): Promise<{ ok: true; state: string; booking: Record<string, unknown> } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('inspection_apply_event', {
    p_booking_id: inspectionBookingId,
    p_event_type: eventType,
    p_event_id: eventId,
    p_payload: payload,
  });
  if (error) {
    if (error.message.includes('check_in_mismatch')) {
      return { ok: false, error: 'That code does not match.' };
    }
    if (error.message.includes('invalid_transition')) {
      return { ok: false, error: 'That step is not available yet.' };
    }
    return { ok: false, error: 'Could not update this inspection.' };
  }
  const parsed = z
    .object({
      ok: z.boolean().optional(),
      state: z.string(),
    })
    .passthrough()
    .safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Inspection updated, but the reply could not be read.' };
  }
  return { ok: true, state: parsed.data.state, booking: parsed.data as Record<string, unknown> };
}

export async function initiateRemoteInspectionPayment(
  client: AskAlertSupabase,
  inspectionBookingId: string,
  purpose: 'fee' | 'job' = 'fee',
): Promise<
  | { ok: true; paymentId: string; sandbox: boolean; amountMinor: number }
  | { ok: false; error: string }
> {
  const idempotencyKey =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? `insp:${purpose}:${inspectionBookingId}:${crypto.randomUUID()}`
      : `insp:${purpose}:${inspectionBookingId}:${Date.now()}`;
  const rpc =
    purpose === 'job' ? 'buyer_initiate_inspection_job_payment' : 'buyer_initiate_inspection_payment';
  const { data, error } = await remote(client).rpc(rpc, {
    p_inspection_booking_id: inspectionBookingId,
    p_idempotency_key: idempotencyKey,
  });
  if (error) {
    return { ok: false, error: 'Could not start inspection payment.' };
  }
  const parsed = z
    .object({
      payment_id: z.string().uuid(),
      sandbox: z.boolean().optional(),
      amount_minor: z.number().int(),
    })
    .safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Payment started, but the reply could not be read.' };
  }
  return {
    ok: true,
    paymentId: parsed.data.payment_id,
    sandbox: parsed.data.sandbox ?? true,
    amountMinor: parsed.data.amount_minor,
  };
}

export const paymentStatusSchema = z.object({
  status: z.string(),
  purpose: z.string(),
  amount_minor: z.number().int().nonnegative(),
  booking_id: z.string().uuid().nullable().optional(),
  invoice_id: z.string().uuid().nullable().optional(),
  invoice_number: z.string().nullable().optional(),
  paid_at: z.string().nullable().optional(),
  failed_reason: z.string().nullable().optional(),
});
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;

export type InitiatePaymentResult =
  | { ok: true; checkoutUrl: string }
  | { ok: false; error: string; code: string };

/**
 * Call the initiate-payment Edge Function through the shared Supabase client so
 * the user JWT is attached automatically. Never pass raw tokens.
 *
 * On 401: refreshes the session once and retries. If the session is still gone,
 * returns code='not_signed_in' so the UI can redirect to sign-in with returnTo.
 */
export async function initiateRemotePayment(
  client: AskAlertSupabase,
  paymentId: string,
): Promise<InitiatePaymentResult> {
  const attempt = async (): Promise<InitiatePaymentResult> => {
    const { data, error } = await client.functions.invoke('initiate-payment', {
      method: 'POST',
      body: { payment_id: paymentId },
    });
    if (error) {
      const ctx = (error as unknown as { context?: Response }).context;
      const httpStatus = ctx?.status ?? 0;
      let code = '';
      try {
        // body is null for non-2xx in functions-js; read from context stream
        const body = ctx ? (await ctx.clone().json() as { code?: string }) : {};
        code = body?.code ?? '';
      } catch { /* non-JSON */ }
      if (httpStatus === 401 || code === 'no_token' || code === 'invalid_token') {
        return { ok: false, error: 'Please sign in again.', code: 'not_signed_in' };
      }
      const link = linkProblem(code);
      if (link) return { ok: false, error: link.text, code };
      if (code === 'payments_not_configured' || httpStatus === 503) {
        return { ok: false, error: 'Payments are not available yet. Please try again later.', code: 'payments_not_configured' };
      }
      if (code === 'flutterwave_error' || httpStatus === 502) {
        return { ok: false, error: 'Flutterwave could not start the payment. Please try again.', code: 'flutterwave_error' };
      }
      if (code === 'amount_invalid') {
        return { ok: false, error: 'The payment amount is invalid. Please contact support.', code: 'amount_invalid' };
      }
      if (code === 'payment_lookup_failed' || httpStatus === 500) {
        return { ok: false, error: 'Could not start checkout. Please try again.', code: 'payment_lookup_failed' };
      }
      if (code === 'payment_not_pending' || httpStatus === 409) {
        return { ok: false, error: 'This payment has already been processed.', code: 'payment_not_pending' };
      }
      return { ok: false, error: 'Could not start checkout. Please try again.', code: code || 'unknown' };
    }
    const body = data as { checkout_url?: string } | null;
    if (!body?.checkout_url) {
      return { ok: false, error: 'Checkout URL missing from response.', code: 'missing_url' };
    }
    return { ok: true, checkoutUrl: body.checkout_url };
  };

  const first = await attempt();
  // On auth failure: refresh session once and retry.
  if (!first.ok && first.code === 'not_signed_in') {
    const { error: refreshErr } = await client.auth.refreshSession();
    if (!refreshErr) {
      return attempt();
    }
  }
  return first;
}

export async function pollRemotePaymentStatus(
  client: AskAlertSupabase,
  paymentId: string,
): Promise<{ ok: true; status: PaymentStatus } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('buyer_poll_payment_status', {
    p_payment_id: paymentId,
  });
  if (error) {
    return { ok: false, error: 'Could not check payment status.' };
  }
  const parsed = paymentStatusSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Payment status came back in an unexpected format.' };
  }
  return { ok: true, status: parsed.data };
}

export async function openRemoteWarrantyClaim(
  client: AskAlertSupabase,
  input: { bookingId?: string | null; inspectionBookingId?: string | null; summary: string },
): Promise<{ ok: true; claimId: string } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('buyer_open_warranty_claim', {
    p_booking_id: input.bookingId ?? null,
    p_summary: input.summary,
    p_inspection_booking_id: input.inspectionBookingId ?? null,
  });
  if (error) {
    if (error.message.includes('warranty_expired')) {
      return { ok: false, error: 'The warranty window for this job has ended.' };
    }
    return { ok: false, error: 'Could not open a warranty claim.' };
  }
  const parsed = z.object({ claim_id: z.string().uuid() }).safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Claim opened, but confirmation could not be read.' };
  }
  return { ok: true, claimId: parsed.data.claim_id };
}

