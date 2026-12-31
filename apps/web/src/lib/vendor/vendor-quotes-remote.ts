import type { SupabaseClient } from '@supabase/supabase-js';
import {
  vendorSendQuoteInputSchema,
  vendorSendQuoteResultSchema,
  type AskAlertSupabase,
} from '@askalert/db';
import { z } from 'zod';
import type {
  VendorBooking,
  VendorDashboardStats,
  VendorLead,
  VendorLeadPhoto,
  VendorQuote,
} from './types';
import { askSummaryShortTitle } from '../format-ask-summary';
import { asQuoteKind, asQuoteStatus, mapDbLeadStatus } from './vendor-desk';

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

const activeQuoteSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    amount_minor: z.number().int(),
    kind: z.string(),
    valid_until: z.string().nullable().optional(),
  })
  .nullable()
  .optional();

const remoteLeadRowSchema = z.object({
  id: z.string(),
  lead_ref: z.string().optional(),
  status: z.string(),
  request_id: z.string().nullable().optional(),
  mission_id: z.string().nullable().optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
  expires_at: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string().optional(),
  category_slug: z.string().nullable().optional(),
  area_slug: z.string().nullable().optional(),
  currency: z.string().optional(),
  matched_by_team: z.boolean().optional(),
  active_quote: activeQuoteSchema,
});

const quoteRevisionSchema = z.object({
  revision: z.number().int(),
  amount_minor: z.number().int(),
  breakdown: z.record(z.string(), z.unknown()).default({}),
  message: z.string().default(''),
  created_by_channel: z.string().default('app'),
  created_at: z.string(),
});

const quoteRowSchema = z.object({
  id: z.string(),
  status: z.string(),
  kind: z.string(),
  amount_minor: z.number().int(),
  breakdown: z.record(z.string(), z.unknown()).default({}),
  message: z.string().default(''),
  revision: z.number().int().default(1),
  valid_until: z.string().nullable().optional(),
  created_by_channel: z.string().default('app'),
  created_at: z.string(),
  revisions: z.array(quoteRevisionSchema).default([]),
});

const leadDetailSchema = z.object({
  id: z.string(),
  lead_ref: z.string().optional(),
  public_ref: z.string().nullable().optional(),
  status: z.string(),
  request_id: z.string().nullable().optional(),
  mission_id: z.string().nullable().optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
  expires_at: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string().optional(),
  matched_by_team: z.boolean().nullish(),
  request: z
    .object({
      category_slug: z.string().nullable().optional(),
      area_slug: z.string().nullable().optional(),
      currency: z.string().optional(),
      need_payload: z.record(z.string(), z.unknown()).optional(),
    })
    .nullable()
    .optional(),
  items: z.array(z.record(z.string(), z.unknown())).default([]),
  quotes: z.array(quoteRowSchema).default([]),
  buyer_brief: z
    .object({
      problem: z.string().optional(),
      inspection_requested: z.boolean().optional(),
      inspection_date: z.string().optional(),
      inspection_time: z.string().optional(),
      preferred_slots: z.string().optional(),
      job_date: z.string().optional(),
      job_time: z.string().optional(),
    })
    .optional(),
});

const remoteBookingRowSchema = z.object({
  id: z.string(),
  kind: z.enum(['booking', 'inspection']).optional(),
  mission_id: z.string().nullable().optional(),
  offer_id: z.string().nullable().optional(),
  request_id: z.string().nullable().optional(),
  status: z.string(),
  total_minor: z.number().int(),
  currency: z.string().default('NGN'),
  created_at: z.string(),
  scheduled_at: z.string().nullable().optional(),
  started_at: z.string().nullable().optional(),
  completed_at: z.string().nullable().optional(),
  buyer_confirmed_at: z.string().nullable().optional(),
  check_in_code: z.string().nullable().optional(),
  slot_label: z.string().nullable().optional(),
  summary: z.string().default('Booking'),
  service_slug: z.string().nullable().optional(),
  service_name: z.string().nullable().optional(),
  visit_at: z.string().nullable().optional(),
  visit_change_by: z.enum(['buyer', 'vendor']).nullable().optional(),
  current_stage: z.string().nullable().optional(),
  next_action_key: z.string().nullable().optional(),
  paid_out_minor: z.number().int().optional(),
  owed_minor: z.number().int().optional(),
});

const dashboardStatsSchema = z.object({
  open_leads: z.number().int().optional(),
  quotes_sent: z.number().int().optional(),
  bookings: z.number().int().optional(),
  response_rate: z.number().optional(),
  acceptance_rate: z.number().optional(),
  time_to_first_quote_minutes: z.number().nullable().optional(),
});

function payloadString(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function payloadPhotos(payload: Record<string, unknown>): VendorLeadPhoto[] {
  const raw = payload.photos;
  if (!Array.isArray(raw)) {
    return [];
  }
  const photos: VendorLeadPhoto[] = [];
  for (const [index, item] of raw.entries()) {
    if (typeof item === 'string' && item.trim()) {
      photos.push({ url: item.trim(), label: `Photo ${index + 1}` });
      continue;
    }
    if (item && typeof item === 'object') {
      const row = item as Record<string, unknown>;
      const url =
        (typeof row.url === 'string' && row.url) ||
        (typeof row.href === 'string' && row.href) ||
        (typeof row.path === 'string' && row.path) ||
        '';
      if (!url) {
        continue;
      }
      photos.push({
        url,
        label: typeof row.label === 'string' ? row.label : `Photo ${index + 1}`,
      });
    }
  }
  return photos;
}

function mapQuote(row: z.infer<typeof quoteRowSchema>): VendorQuote {
  return {
    id: row.id,
    status: asQuoteStatus(row.status),
    kind: asQuoteKind(row.kind),
    amountMinor: row.amount_minor,
    breakdown: row.breakdown,
    message: row.message,
    revision: row.revision,
    validUntil: row.valid_until ?? null,
    createdByChannel: row.created_by_channel,
    createdAt: row.created_at,
    revisions: row.revisions.map((revision) => ({
      revision: revision.revision,
      amountMinor: revision.amount_minor,
      breakdown: revision.breakdown,
      message: revision.message,
      createdByChannel: revision.created_by_channel,
      createdAt: revision.created_at,
    })),
  };
}

export function remoteLeadToVendorLead(row: z.infer<typeof remoteLeadRowSchema>): VendorLead {
  const payload = row.payload ?? {};
  const summary =
    payloadString(payload, 'summary') ??
    payloadString(payload, 'title') ??
    'New lead';
  const title = askSummaryShortTitle(summary, 'New lead');
  const categorySlug =
    row.category_slug ??
    (typeof payload.categorySlug === 'string' ? payload.categorySlug : 'service');
  const categoryName = categorySlug.replace(/-/g, ' ');
  const activeQuote = row.active_quote
    ? {
        id: row.active_quote.id,
        status: asQuoteStatus(row.active_quote.status),
        amountMinor: row.active_quote.amount_minor,
        kind: asQuoteKind(row.active_quote.kind),
        validUntil: row.active_quote.valid_until ?? null,
      }
    : null;

  return {
    id: row.id,
    categorySlug,
    categoryName,
    title,
    area:
      row.area_slug?.replace(/^lagos:/, '') ??
      (typeof payload.areaSlug === 'string'
        ? payload.areaSlug.replace(/^lagos:/, '')
        : 'Lekki'),
    summary,
    status: mapDbLeadStatus(row.status, activeQuote),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at ?? null,
    unread: row.status === 'sent',
    matchedByTeam: row.matched_by_team === true,
    requestId: row.request_id ?? null,
    buyerAlias: payloadString(payload, 'buyerAlias') ?? payloadString(payload, 'buyer_alias') ?? 'Buyer',
    photos: payloadPhotos(payload),
    transcript: payloadString(payload, 'transcript'),
    deadline:
      payloadString(payload, 'deadline') ??
      (typeof payload.deadline === 'string' ? payload.deadline : null),
    activeQuote,
  };
}

export async function listRemoteVendorLeads(
  client: AskAlertSupabase,
): Promise<{ ok: true; leads: VendorLead[] } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('vendor_list_leads');
  if (error) {
    return { ok: false, error: 'Could not load your leads right now.' };
  }
  const parsed = z.array(remoteLeadRowSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'Leads came back in an unexpected format.' };
  }
  return { ok: true, leads: parsed.data.map(remoteLeadToVendorLead) };
}

/** Photos the buyer sent with the request, once each has been checked. Links work for ten minutes. */
async function requestPhotos(client: AskAlertSupabase, requestId: string): Promise<VendorLeadPhoto[]> {
  const { data } = await remote(client).rpc('request_photos', { p_request_id: requestId });
  const rows = z.array(z.object({ path: z.string().nullable() })).safeParse(data);
  const photos: VendorLeadPhoto[] = [];
  for (const { path } of rows.success ? rows.data : []) {
    const signed = path ? await client.storage.from('message-media').createSignedUrl(path, 600) : null;
    if (signed?.data?.signedUrl) photos.push({ url: signed.data.signedUrl, ...(path ? { path } : {}), label: `Photo ${photos.length + 1}` });
  }
  return photos;
}

export async function getRemoteVendorLead(
  client: AskAlertSupabase,
  leadId: string,
): Promise<{ ok: true; lead: VendorLead } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('vendor_get_lead', { p_lead_id: leadId });
  if (error) {
    return { ok: false, error: 'Could not load this lead.' };
  }
  const parsed = leadDetailSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Lead detail came back in an unexpected format.' };
  }
  const row = parsed.data;
  const need = row.request?.need_payload ?? {};
  const payload = { ...row.payload, ...need };
  const quotes = row.quotes.map(mapQuote);
  const active =
    quotes.find((quote) =>
      ['sent', 'viewed', 'countered', 'accepted'].includes(quote.status),
    ) ?? null;
  const base = remoteLeadToVendorLead({
    id: row.id,
    lead_ref: row.lead_ref,
    status: row.status,
    request_id: row.request_id,
    mission_id: row.mission_id,
    payload,
    expires_at: row.expires_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    category_slug: row.request?.category_slug ?? null,
    area_slug: row.request?.area_slug ?? null,
    currency: row.request?.currency,
    matched_by_team: row.matched_by_team === true,
    active_quote: active
      ? {
          id: active.id,
          status: active.status,
          amount_minor: active.amountMinor,
          kind: active.kind,
          valid_until: active.validUntil,
        }
      : null,
  });
  return {
    ok: true,
    lead: {
      ...base,
      publicRef: row.public_ref ?? null,
      brief: row.buyer_brief
        ? {
            problem: row.buyer_brief.problem,
            inspectionRequested: row.buyer_brief.inspection_requested,
            inspectionDate: row.buyer_brief.inspection_date,
            inspectionTime: row.buyer_brief.inspection_time,
            preferredSlots: row.buyer_brief.preferred_slots,
            jobDate: row.buyer_brief.job_date,
            jobTime: row.buyer_brief.job_time,
          }
        : undefined,
      ...(row.request_id ? { photos: await requestPhotos(client, row.request_id) } : {}),
      quotes,
      unread: false,
    },
  };
}

export async function sendRemoteVendorQuote(
  client: AskAlertSupabase,
  input: z.infer<typeof vendorSendQuoteInputSchema>,
): Promise<{ ok: true; quoteId: string } | { ok: false; error: string }> {
  const checked = vendorSendQuoteInputSchema.safeParse(input);
  if (!checked.success) {
    return { ok: false, error: checked.error.issues[0]?.message ?? 'Check your quote details.' };
  }
  const { data, error } = await remote(client).rpc('vendor_send_quote', {
    p_lead_id: checked.data.leadId,
    p_kind: checked.data.kind,
    p_amount_minor: checked.data.amountMinor,
    p_breakdown: checked.data.breakdown,
    p_message: checked.data.message,
    p_request_item_id: checked.data.requestItemId ?? null,
    p_valid_hours: checked.data.validHours,
    p_channel: checked.data.channel,
  });
  if (error) {
    const range = /inspection_fee_out_of_range: allowed (.+) to (.+)$/.exec(error.message);
    if (range) {
      return { ok: false, error: `The inspection fee must be between ${range[1]} and ${range[2]}.` };
    }
    if (error.message.includes('vendor_tier_required')) {
      return { ok: false, error: 'You need Business verification before you can offer property viewings.' };
    }
    if (error.message.includes('inspection_offer_required')) {
      return { ok: false, error: 'This service takes a viewing fee only. Send it as an inspection offer.' };
    }
    if (error.message.includes('lead_not_open')) {
      return { ok: false, error: 'This lead is no longer open for quotes.' };
    }
    if (error.message.includes('insufficient_credits')) {
      return { ok: false, error: 'Your vendor credit does not cover the price of this lead. Top up under Plans and credits.' };
    }
    return { ok: false, error: 'Could not send your quote. Please try again.' };
  }
  const parsed = vendorSendQuoteResultSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Quote sent, but confirmation could not be read.' };
  }
  return { ok: true, quoteId: parsed.data.quote_id };
}

export async function reviseRemoteVendorQuote(
  client: AskAlertSupabase,
  input: {
    quoteId: string;
    amountMinor: number;
    breakdown?: Record<string, unknown>;
    message?: string;
  },
): Promise<{ ok: true; revision: number } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('vendor_revise_quote', {
    p_quote_id: input.quoteId,
    p_amount_minor: input.amountMinor,
    p_breakdown: input.breakdown ?? {},
    p_message: input.message ?? '',
    p_channel: 'app',
  });
  if (error) {
    const range = /inspection_fee_out_of_range: allowed (.+) to (.+)$/.exec(error.message);
    if (range) {
      return { ok: false, error: `The inspection fee must be between ${range[1]} and ${range[2]}.` };
    }
    if (error.message.includes('quote_not_editable')) {
      return { ok: false, error: 'This quote can no longer be revised.' };
    }
    if (error.message.includes('quote_accepted')) {
      return { ok: false, error: 'This quote was already accepted.' };
    }
    return { ok: false, error: 'Could not revise this quote.' };
  }
  const parsed = z
    .object({ quote_id: z.string(), revision: z.number().int(), status: z.string() })
    .safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Quote revised, but confirmation could not be read.' };
  }
  return { ok: true, revision: parsed.data.revision };
}

export async function withdrawRemoteVendorQuote(
  client: AskAlertSupabase,
  quoteId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('vendor_withdraw_quote', {
    p_quote_id: quoteId,
  });
  if (error) {
    if (error.message.includes('quote_accepted')) {
      return { ok: false, error: 'An accepted quote cannot be withdrawn.' };
    }
    return { ok: false, error: 'Could not withdraw this quote.' };
  }
  return { ok: true };
}

export async function declineRemoteVendorLead(
  client: AskAlertSupabase,
  leadId: string,
  reason = '',
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('vendor_decline_lead', {
    p_lead_id: leadId,
    p_reason: reason,
  });
  if (error) {
    return { ok: false, error: 'Could not decline this lead.' };
  }
  return { ok: true };
}

export async function listRemoteVendorBookings(
  client: AskAlertSupabase,
): Promise<{ ok: true; bookings: VendorBooking[] } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('vendor_list_bookings');
  if (error) {
    return { ok: false, error: 'Could not load your bookings.' };
  }
  const parsed = z.array(remoteBookingRowSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'Bookings came back in an unexpected format.' };
  }
  const bookings: VendorBooking[] = parsed.data.map((row) => {
    const done =
      row.status === 'completed' ||
      row.status === 'COMPLETED' ||
      row.status === 'WARRANTY' ||
      row.status === 'CLOSED';
    const cancelled = row.status === 'cancelled' || row.status === 'CANCELLED' || row.status === 'DECLINED';
    return {
      id: row.id,
      leadId: row.request_id ?? row.id,
      title: row.summary,
      amountMinor: row.total_minor,
      when: row.scheduled_at ?? row.created_at,
      status: done ? 'done' : cancelled ? 'cancelled' : row.status === 'paid' ? 'paid' : 'upcoming',
      kind: row.kind ?? 'booking',
      rawStatus: row.status,
      scheduledAt: row.scheduled_at,
      checkInCode: row.check_in_code,
      startedAt: row.started_at,
      buyerConfirmedAt: row.buyer_confirmed_at,
      completedAt: row.completed_at,
      slotLabel: row.slot_label,
      serviceSlug: row.service_slug,
      serviceName: row.service_name,
      visitAt: row.visit_at,
      visitChangeBy: row.visit_change_by,
      currentStage: row.current_stage,
      nextActionKey: row.next_action_key,
      paidOutMinor: row.paid_out_minor ?? 0,
      owedMinor: row.owed_minor ?? 0,
    };
  });
  return { ok: true, bookings };
}

export async function markRemoteVendorBookingCompleted(
  client: AskAlertSupabase,
  bookingId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('vendor_mark_booking_completed', {
    p_booking_id: bookingId,
  });
  if (error) {
    if (error.message.includes('booking_not_paid')) {
      return { ok: false, error: 'Payment must clear before you mark this done.' };
    }
    return { ok: false, error: 'Could not mark this booking completed.' };
  }
  return { ok: true };
}

export async function scheduleRemoteVendorBooking(
  client: AskAlertSupabase,
  bookingId: string,
  scheduledAt: string,
  note = '',
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('vendor_schedule_booking', {
    p_booking_id: bookingId,
    p_scheduled_at: scheduledAt,
    p_note: note,
  });
  if (error) {
    return { ok: false, error: 'Could not save the schedule.' };
  }
  return { ok: true };
}

export async function startRemoteVendorBooking(
  client: AskAlertSupabase,
  bookingId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('vendor_start_booking', {
    p_booking_id: bookingId,
  });
  if (error) {
    return {
      ok: false,
      error: error.message.includes('visit_photo_required')
        ? 'Send your visit photo first. Open the booking to take it.'
        : 'Could not start this job.',
    };
  }
  return { ok: true };
}

export async function applyRemoteVendorInspectionEvent(
  client: AskAlertSupabase,
  inspectionBookingId: string,
  eventType: string,
  eventId: string,
  payload: Record<string, unknown> = {},
): Promise<{ ok: true; state: string } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('inspection_apply_event', {
    p_booking_id: inspectionBookingId,
    p_event_type: eventType,
    p_event_id: eventId,
    p_payload: payload,
  });
  if (error) {
    if (error.message.includes('check_in_mismatch')) {
      return { ok: false, error: 'That check-in code does not match.' };
    }
    return { ok: false, error: 'Could not update this inspection.' };
  }
  const parsed = z.object({ state: z.string() }).passthrough().safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Inspection updated, but the reply could not be read.' };
  }
  return { ok: true, state: parsed.data.state };
}

export async function fetchRemoteVendorDashboardStats(
  client: AskAlertSupabase,
): Promise<{ ok: true; stats: VendorDashboardStats } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('vendor_dashboard_stats');
  if (error) {
    return { ok: false, error: 'Could not load dashboard stats.' };
  }
  const parsed = dashboardStatsSchema.safeParse(data ?? {});
  if (!parsed.success) {
    return { ok: false, error: 'Dashboard stats came back in an unexpected format.' };
  }
  return {
    ok: true,
    stats: {
      openLeads: parsed.data.open_leads ?? 0,
      quotesSent: parsed.data.quotes_sent ?? 0,
      bookings: parsed.data.bookings ?? 0,
      responseRate: parsed.data.response_rate ?? 0,
      acceptanceRate: parsed.data.acceptance_rate ?? 0,
      timeToFirstQuoteMinutes: parsed.data.time_to_first_quote_minutes ?? null,
    },
  };
}
