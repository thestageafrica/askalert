/** Dispute/Support inbox: read every case, reply, open photos and close support messages. */
import type { AskAlertSupabase } from '@askalert/db';
import { z } from 'zod';

type Failure = { message: string } | null;

/** The few calls this inbox makes; the generated types do not list these functions yet. */
interface SupportClient {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: Failure }>;
  storage: {
    from: (bucket: string) => {
      createSignedUrl: (path: string, seconds: number) => Promise<{ data: { signedUrl: string } | null; error: Failure }>;
    };
  };
}

function support(client: AskAlertSupabase): SupportClient {
  return client as unknown as SupportClient;
}

const moneySchema = z.object({ kind: z.enum(['payment', 'payout']), id: z.string(), purpose: z.string(), status: z.string(), amount_minor: z.number().int(), at: z.string() });
export type SupportMoney = z.infer<typeof moneySchema>;
const refSchema = z.object({ id: z.string(), ref: z.string() });
const caseSchema = z.object({
  kind: z.enum(['claim', 'ticket']),
  id: z.string(),
  status: z.enum(['open', 'under_review', 'in_progress', 'resolved', 'closed']),
  subject: z.string().nullable(),
  message: z.string(),
  opened_by: z.enum(['buyer', 'vendor', 'admin']),
  booking_issue: z.boolean(),
  booking_id: z.string().nullable(),
  request_id: z.string().nullable().default(null),
  resolution_note: z.string().nullable(),
  created_at: z.string(),
  job_title: z.string().nullable(),
  job_ref: z.string().nullable(),
  messages: z.array(z.object({ id: z.string(), role: z.enum(['buyer', 'vendor', 'admin']), body: z.string(), created_at: z.string(), avatar_url: z.string().nullable().default(null) })),
  photos: z.array(z.object({ id: z.string(), path: z.string(), status: z.enum(['scanning', 'clean', 'rejected', 'not_scanned']) })),
  category: z.string().nullable().default(null),
  money: moneySchema.nullable().default(null),
  assignee: z.object({ id: z.string(), name: z.string() }).nullable(),
  waiting_since: z.string().nullable(),
  due_at: z.string().nullable(),
  late: z.boolean(),
  escalated: z.boolean(),
  rating: z.number().int().nullable(),
  rating_note: z.string().nullable(),
  joined_ref: z.string().nullable(),
  linked: refSchema.nullable(),
  linked_from: z.array(refSchema),
  notes: z.array(z.object({ id: z.string(), body: z.string(), at: z.string(), by: z.string() })),
});
export type AdminSupportCase = z.infer<typeof caseSchema>;
const queueSchema = z.object({
  cases: z.array(caseSchema),
  counts: z.object({
    waiting: z.number(), late: z.number(), escalated: z.number(), mine: z.number(), unassigned: z.number(), open_tickets: z.number(), open_disputes: z.number(),
  }),
  rating: z.object({ count: z.number(), average: z.coerce.number().nullable() }),
  staff: z.array(z.object({ id: z.string(), name: z.string() })),
  replies: z.array(z.object({ id: z.string(), title: z.string(), body: z.string() })),
});
export type SupportQueue = z.infer<typeof queueSchema>;
export type ReadyReply = SupportQueue['replies'][number];

/** An empty string means "any". The search words go in the request body and never in the address bar. */
export type QueueFilters = { status: 'waiting' | 'open' | 'done' | 'all'; kind: string; category: string; assignee: string; side: string; older: string; search: string };
export const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  payment: 'Payment', booking: 'Booking', request: 'Request', dispute: 'Dispute', account: 'Account', vendor: 'Vendor', general: 'General', other: 'Other',
};

export function queueArgs(f: QueueFilters): Record<string, unknown> {
  return {
    p_status: f.status, p_kind: f.kind || null, p_category: f.category || null, p_assignee: f.assignee || null, p_side: f.side || null,
    p_older_hours: f.older ? Number(f.older) : null, p_search: f.search.trim() || null,
  };
}

export async function fetchSupportQueue(client: AskAlertSupabase, filters: QueueFilters): Promise<SupportQueue | null> {
  const { data, error } = await support(client).rpc('admin_support_queue', queueArgs(filters));
  const parsed = queueSchema.safeParse(data);
  return !error && parsed.success ? parsed.data : null;
}

const relatedSchema = z.object({
  tickets: z.array(z.object({ id: z.string(), ref: z.string(), subject: z.string() })),
  claims: z.array(z.object({ id: z.string(), ref: z.string(), subject: z.string() })),
  money: z.array(moneySchema),
});
export type SupportRelated = z.infer<typeof relatedSchema>;
export async function fetchRelated(client: AskAlertSupabase, ticketId: string): Promise<SupportRelated | null> {
  const { data, error } = await support(client).rpc('admin_support_related', { p_ticket_id: ticketId });
  const parsed = relatedSchema.safeParse(data);
  return !error && parsed.success ? parsed.data : null;
}

/** Null when it worked, or a line to show. */
export async function supportAction(client: AskAlertSupabase, fn: string, args: Record<string, unknown>): Promise<string | null> {
  const { error } = await support(client).rpc(fn, args);
  if (!error) return null;
  if (/permission_denied|not_authorised/.test(error.message)) return 'Your role does not allow this.';
  if (/not_same_person/.test(error.message)) return 'That belongs to another person.';
  if (/case_closed|joined/.test(error.message)) return 'That one is already closed or joined.';
  if (/wording_not_allowed/.test(error.message)) return 'That uses a word we do not show to people. Please change it.';
  if (/message_length/.test(error.message)) return 'It is too short or too long.';
  return 'That did not go through. Please try again.';
}

export async function replySupportCase(client: AskAlertSupabase, item: Pick<AdminSupportCase, 'kind' | 'id'>, body: string): Promise<boolean> {
  const { error } = await support(client).rpc('support_case_reply', { p_kind: item.kind, p_id: item.id, p_body: body });
  return !error;
}

export async function setTicketStatus(client: AskAlertSupabase, ticketId: string, status: 'resolved' | 'closed' | 'open' | 'in_progress'): Promise<boolean> {
  const { error } = await support(client).rpc('admin_set_ticket_status', { p_ticket_id: ticketId, p_status: status });
  return !error;
}

export async function supportPhotoUrl(client: AskAlertSupabase, path: string): Promise<string | null> {
  const { data, error } = await support(client).storage.from('case-evidence').createSignedUrl(path, 300);
  return error ? null : (data?.signedUrl ?? null);
}

/** How long a case has waited for AskAlert, in words, and how urgent that is. */
export function waitingAge(sinceIso: string, now: number = Date.now()): { label: string; tone: 'success' | 'warning' | 'danger'; hours: number } {
  const hours = Math.max(0, Math.floor((now - Date.parse(sinceIso)) / 3_600_000));
  const label = hours < 1 ? 'Under 1 hour' : hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d ${hours % 24}h`;
  return { label, hours, tone: hours >= 24 ? 'danger' : hours >= 8 ? 'warning' : 'success' };
}

/** "2h left" or "3h late" against the target reply time. */
export function dueLabel(dueAt: string, now: number = Date.now()): { label: string; tone: 'neutral' | 'warning' | 'danger' } {
  const minutes = Math.round((Date.parse(dueAt) - now) / 60_000);
  const size = Math.abs(minutes);
  const words = size < 60 ? `${size}m` : size < 1440 ? `${Math.floor(size / 60)}h` : `${Math.floor(size / 1440)}d ${Math.floor((size % 1440) / 60)}h`;
  return minutes < 0 ? { label: `${words} late`, tone: 'danger' } : { label: `${words} left`, tone: minutes < 120 ? 'warning' : 'neutral' };
}
