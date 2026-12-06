import type { SupabaseClient } from '@supabase/supabase-js';
import {
  vendorSendQuoteInputSchema,
  vendorSendQuoteResultSchema,
  type AskAlertSupabase,
} from '@askalert/db';
import { z } from 'zod';
import type { VendorBooking, VendorLead, VendorLeadStatus } from './types';
import { askSummaryShortTitle } from '../format-ask-summary';

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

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
  budget_min_minor: z.number().int().nullable().optional(),
  budget_max_minor: z.number().int().nullable().optional(),
  currency: z.string().optional(),
  active_quote: z
    .object({
      id: z.string(),
      status: z.string(),
      amount_minor: z.number().int(),
      kind: z.string(),
      valid_until: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});

const remoteBookingRowSchema = z.object({
  id: z.string(),
  mission_id: z.string().nullable().optional(),
  offer_id: z.string().nullable().optional(),
  request_id: z.string().nullable().optional(),
  status: z.string(),
  total_minor: z.number().int(),
  currency: z.string().default('NGN'),
  created_at: z.string(),
  summary: z.string().default('Booking'),
});

function mapLeadStatus(dbStatus: string, hasActiveQuote: boolean): VendorLeadStatus {
  if (hasActiveQuote || dbStatus === 'quoted') {
    return 'quoted';
  }
  if (dbStatus === 'declined') {
    return 'declined';
  }
  if (dbStatus === 'viewed' || dbStatus === 'sent') {
    return 'new';
  }
  return 'new';
}

function remoteLeadToVendorLead(row: z.infer<typeof remoteLeadRowSchema>): VendorLead {
  const payload = row.payload ?? {};
  const summary =
    typeof payload.summary === 'string' && payload.summary.trim()
      ? payload.summary.trim()
      : 'New lead';
  const title = askSummaryShortTitle(summary, 'New lead');
  const categorySlug =
    row.category_slug ??
    (typeof payload.categorySlug === 'string' ? payload.categorySlug : 'service');
  const categoryName = categorySlug.replace(/-/g, ' ');
  const budget =
    row.budget_max_minor ??
    row.budget_min_minor ??
    (typeof payload.budgetMaxMinor === 'number' ? payload.budgetMaxMinor : 0);

  return {
    id: row.id,
    categorySlug,
    categoryName,
    title,
    area:
      row.area_slug ??
      (typeof payload.areaSlug === 'string' ? payload.areaSlug.replace(/^lagos:/, '') : 'Lekki'),
    budgetMinor: budget,
    summary,
    status: mapLeadStatus(row.status, Boolean(row.active_quote?.id)),
    createdAt: row.created_at,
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
    if (error.message.includes('lead_not_open')) {
      return { ok: false, error: 'This lead is no longer open for quotes.' };
    }
    return { ok: false, error: 'Could not send your quote. Please try again.' };
  }
  const parsed = vendorSendQuoteResultSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Quote sent, but confirmation could not be read.' };
  }
  return { ok: true, quoteId: parsed.data.quote_id };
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
  const bookings: VendorBooking[] = parsed.data.map((row) => ({
    id: row.id,
    leadId: row.request_id ?? row.id,
    title: row.summary,
    amountMinor: row.total_minor,
    when: row.created_at,
    status: row.status === 'completed' ? 'done' : row.status === 'cancelled' ? 'cancelled' : 'upcoming',
  }));
  return { ok: true, bookings };
}

export async function fetchRemoteVendorDashboardStats(
  client: AskAlertSupabase,
): Promise<{ ok: true; stats: Record<string, unknown> } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('vendor_dashboard_stats');
  if (error) {
    return { ok: false, error: 'Could not load dashboard stats.' };
  }
  return { ok: true, stats: (data ?? {}) as Record<string, unknown> };
}