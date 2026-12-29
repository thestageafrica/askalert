/**
 * The Dispute/Support page: cases a buyer or vendor raised or is part of. The database decides who
 * sees what; this file reads it and runs the form, replies and photos.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AskAlertSupabase } from '@askalert/db';
import { z } from 'zod';
import { appLimit, overMb } from './app-limits';
import { compressChatImage } from './chat-media';

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

export type SupportMode = 'buyer' | 'vendor';
export type CaseType = 'dispute' | 'support';

const optionSchema = z.object({
  request_id: z.string(),
  ref: z.string().nullable(),
  title: z.string().nullable(),
  service_name: z.string().nullable(),
  created_at: z.string(),
  booked: z.boolean(),
  stage: z.string().nullable().optional(),
});
export type SupportOption = z.infer<typeof optionSchema>;

const disputeSchema = z.object({
  words: z.object({ decision: z.string(), next_step: z.string() }).nullable(),
  respond_by: z.string().nullable(),
  evidence_until: z.string().nullable(),
  can_add: z.boolean(),
  redo_at: z.string().nullable(),
  appeal_until: z.string().nullable(),
  appeal: z.object({ status: z.string(), outcome: z.string().nullable() }).nullable(),
  refund_waiting: z.boolean(),
});

const moneySchema = z.object({
  kind: z.enum(['payment', 'payout']),
  id: z.string(),
  purpose: z.string(),
  status: z.string(),
  amount_minor: z.number().int(),
  at: z.string(),
});
export type SupportMoney = z.infer<typeof moneySchema>;

const caseSchema = z.object({
  kind: z.enum(['claim', 'ticket']),
  id: z.string(),
  status: z.enum(['open', 'under_review', 'in_progress', 'resolved', 'closed']),
  subject: z.string().nullable(),
  message: z.string(),
  opened_by: z.enum(['buyer', 'vendor', 'admin']),
  request_id: z.string().nullable().optional(),
  booking_id: z.string().nullable().optional(),
  payout_frozen: z.boolean().optional().default(false),
  resolution_note: z.string().nullable(),
  created_at: z.string(),
  job_title: z.string().nullable(),
  job_ref: z.string().nullable(),
  messages: z.array(
    z.object({ id: z.string(), role: z.enum(['buyer', 'vendor', 'admin']), mine: z.boolean(), body: z.string(), created_at: z.string(), avatar_url: z.string().nullable().default(null) }),
  ),
  photos: z.array(z.object({ id: z.string(), path: z.string(), status: z.enum(['scanning', 'clean', 'rejected', 'not_scanned']) })),
  /** Only on a dispute. */
  dispute: disputeSchema.optional(),
  category: z.string().nullable().optional(),
  unread: z.boolean().optional(),
  money: moneySchema.nullable().optional(),
  /** A finished support message can be opened again until then. */
  reopen_until: z.string().nullable().optional(),
  can_rate: z.boolean().optional(),
  rating: z.number().int().nullable().optional(),
  /** This message was joined with another one. */
  joined_ref: z.string().nullable().optional(),
});
export type SupportCase = z.infer<typeof caseSchema>;

export const CASE_STATUS_LABEL: Record<SupportCase['status'], string> = {
  open: 'Open',
  under_review: 'Under review',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

/** A finished support message can be opened again for a few days. */
export function canReopen(item: Pick<SupportCase, 'kind' | 'status' | 'reopen_until'>, now: number): boolean {
  return item.kind === 'ticket' && (item.status === 'resolved' || item.status === 'closed') && Boolean(item.reopen_until && Date.parse(item.reopen_until) > now);
}

/** Replies stop once a dispute is decided or a support message is finished. A finished one is opened again first. */
export function canReply(item: Pick<SupportCase, 'kind' | 'status' | 'dispute' | 'reopen_until'>): boolean {
  if (item.kind === 'ticket') return item.status === 'open' || item.status === 'in_progress' || (item.status === 'resolved' && item.reopen_until === undefined);
  return (item.status === 'open' || item.status === 'under_review') && item.dispute?.can_add !== false;
}

/** A decision on a booking can be appealed once by each side, for a few days. */
export function appealOpen(item: Pick<SupportCase, 'booking_id' | 'dispute' | 'status'>, now: number): boolean {
  const d = item.dispute;
  return Boolean(item.booking_id && d?.words && !d.appeal && d.appeal_until && Date.parse(d.appeal_until) > now);
}

/** "Tuesday 5 January, 4:30 pm" in Lagos time. */
export function longDate(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? ''
    : at.toLocaleString('en-NG', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });
}

export function optionLabel(option: SupportOption, mode: SupportMode): string {
  const title = option.title?.trim() || option.service_name || 'Request';
  const short = title.length > 60 ? `${title.slice(0, 57)}…` : title;
  const stage = option.booked ? 'Booking' : mode === 'vendor' ? 'Lead' : 'Request';
  return [stage, option.ref, short].filter(Boolean).join(' · ');
}

const ERROR_TEXT: Record<string, string> = {
  not_signed_in: 'Sign in first.',
  subject_length: 'Give it a short subject, at least 3 characters.',
  message_length: 'Write a bit more, at least 10 characters.',
  request_required: 'Choose what the dispute is about.',
  request_not_yours: 'We could not find that on your account.',
  already_open: 'There is already an open dispute for this. Reply on it below.',
  too_many_cases: 'You have sent several messages recently. Please wait a while.',
  evidence_closed: 'The time to add notes and photos has ended. AskAlert will ask if we need more.',
  case_closed: 'This case is closed. Start a new one if you still need help.',
  photo_limit: 'You can add up to 5 photos to a case.',
  photo_type: 'Use a JPG, PNG or WebP photo.',
  payment_not_yours: 'We could not find that payment on your account.',
  reopen_ended: 'This message is too old to open again. Start a new one and we will help.',
  not_finished: 'You can rate this once it is finished.',
  note_length: 'Keep the note under 300 characters.',
};

export function supportError(message: string | undefined): string {
  const code = Object.keys(ERROR_TEXT).find((c) => message?.includes(c));
  return code ? ERROR_TEXT[code]! : 'That did not go through. Please try again.';
}

type Result = { ok: true } | { ok: false; error: string };

export async function listSupportOptions(client: AskAlertSupabase, mode: SupportMode): Promise<SupportOption[] | null> {
  const { data, error } = await remote(client).rpc('support_options', { p_mode: mode });
  const parsed = z.array(optionSchema).safeParse(data);
  return !error && parsed.success ? parsed.data : null;
}

export async function listSupportCases(client: AskAlertSupabase, mode: SupportMode): Promise<SupportCase[] | null> {
  const { data, error } = await remote(client).rpc('list_my_support_cases', { p_mode: mode });
  const parsed = z.array(caseSchema).safeParse(data);
  return !error && parsed.success ? parsed.data : null;
}

export async function submitSupportCase(
  client: AskAlertSupabase,
  input: { mode: SupportMode; type: CaseType; requestId: string | null; category: string; subject: string; message: string },
): Promise<{ ok: true; id: string; kind: 'claim' | 'ticket'; payoutFrozen: boolean } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('submit_support_case', {
    p_mode: input.mode,
    p_type: input.type,
    p_request_id: input.requestId,
    p_category: input.category,
    p_subject: input.subject,
    p_message: input.message,
  });
  if (error) return { ok: false, error: supportError(error.message) };
  const parsed = z.object({ id: z.string(), kind: z.enum(['claim', 'ticket']), payout_frozen: z.boolean().optional() }).safeParse(data);
  return parsed.success
    ? { ok: true, id: parsed.data.id, kind: parsed.data.kind, payoutFrozen: parsed.data.payout_frozen ?? false }
    : { ok: false, error: supportError(undefined) };
}

const PURPOSE: Readonly<Record<string, string>> = {
  payout: 'Payout to you',
  plan: 'Plan',
  buyer_starter: 'Plan',
  vendor_pro: 'Plan',
  credit_topup: 'Credit top-up',
  club_order: 'Ivy Club order',
  inspection_fee: 'Visit fee',
};

/** "Payout to you · ₦18,000 · 4 Jan". */
export function moneyLabel(money: SupportMoney): string {
  const naira = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', minimumFractionDigits: money.amount_minor % 100 === 0 ? 0 : 2, maximumFractionDigits: money.amount_minor % 100 === 0 ? 0 : 2 }).format(money.amount_minor / 100);
  const day = new Date(money.at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });
  return [PURPOSE[money.purpose] ?? 'Job payment', naira, day].join(' · ');
}

export async function listSupportMoney(client: AskAlertSupabase, mode: SupportMode): Promise<SupportMoney[]> {
  const { data, error } = await remote(client).rpc('support_money_options', { p_mode: mode });
  const parsed = z.array(moneySchema).safeParse(data);
  return !error && parsed.success ? parsed.data : [];
}

export async function submitSupportTicket(
  client: AskAlertSupabase,
  input: { mode: SupportMode; requestId: string | null; category: string; money: SupportMoney | null; subject: string; message: string },
): Promise<{ ok: true; id: string; kind: 'ticket'; payoutFrozen: false } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('submit_support_ticket', {
    p_mode: input.mode,
    p_category: input.category,
    p_request_id: input.requestId,
    p_money_kind: input.money?.kind ?? null,
    p_money_id: input.money?.id ?? null,
    p_subject: input.subject,
    p_message: input.message,
  });
  const parsed = z.object({ id: z.string() }).safeParse(data);
  return !error && parsed.success ? { ok: true, id: parsed.data.id, kind: 'ticket', payoutFrozen: false } : { ok: false, error: supportError(error?.message) };
}

async function act(client: AskAlertSupabase, fn: string, args: Record<string, unknown>): Promise<Result> {
  const { error } = await remote(client).rpc(fn, args);
  return error ? { ok: false, error: supportError(error.message) } : { ok: true };
}
export const markCaseRead = (client: AskAlertSupabase, item: Pick<SupportCase, 'kind' | 'id'>) =>
  act(client, 'support_case_read', { p_kind: item.kind, p_id: item.id });
export const reopenCase = (client: AskAlertSupabase, item: Pick<SupportCase, 'id'>) => act(client, 'support_reopen', { p_ticket_id: item.id });
export const rateCase = (client: AskAlertSupabase, item: Pick<SupportCase, 'kind' | 'id'>, score: number, note: string) =>
  act(client, 'support_rate', { p_kind: item.kind, p_id: item.id, p_score: score, p_note: note.trim() || null });

export async function replyToCase(client: AskAlertSupabase, item: Pick<SupportCase, 'kind' | 'id'>, body: string): Promise<Result> {
  const { error } = await remote(client).rpc('support_case_reply', { p_kind: item.kind, p_id: item.id, p_body: body });
  return error ? { ok: false, error: supportError(error.message) } : { ok: true };
}

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export async function addCasePhoto(client: AskAlertSupabase, item: Pick<SupportCase, 'kind' | 'id'>, file: File): Promise<Result> {
  if (!PHOTO_TYPES.includes(file.type)) return { ok: false, error: ERROR_TEXT.photo_type! };
  // Drawn again on the phone, so where it was taken does not leave with it.
  const small = await compressChatImage(file, 0);
  if (!small.ok) return { ok: false, error: small.error };
  if (overMb(small.blob.size, 'case_photo_mb')) return { ok: false, error: `That photo is larger than ${appLimit('case_photo_mb')} MB.` };
  const started = await remote(client).rpc('support_start_photo', { p_kind: item.kind, p_id: item.id, p_content_type: small.mime });
  if (started.error) return { ok: false, error: supportError(started.error.message) };
  const row = z.object({ photo_id: z.string(), path: z.string() }).safeParse(started.data);
  if (!row.success) return { ok: false, error: supportError(undefined) };
  const uploaded = await remote(client).storage.from('case-evidence').upload(row.data.path, small.blob, { contentType: small.mime });
  if (uploaded.error) return { ok: false, error: 'The photo did not upload. Check your connection and try again.' };
  const submitted = await remote(client).rpc('support_submit_photo', { p_photo_id: row.data.photo_id });
  return submitted.error ? { ok: false, error: supportError(submitted.error.message) } : { ok: true };
}

/** A link that stops working after a few minutes. Null while the photo is still being checked. */
export async function casePhotoUrl(client: AskAlertSupabase, path: string): Promise<string | null> {
  const { data, error } = await remote(client).storage.from('case-evidence').createSignedUrl(path, 300);
  return error ? null : (data?.signedUrl ?? null);
}
