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
});
export type AdminSupportCase = z.infer<typeof caseSchema>;
export type CaseFilter = 'open' | 'done' | 'all';

export async function fetchSupportCases(client: AskAlertSupabase, filter: CaseFilter): Promise<AdminSupportCase[] | null> {
  const { data, error } = await support(client).rpc('admin_list_support_cases', { p_status: filter });
  const parsed = z.array(caseSchema).safeParse(data);
  return !error && parsed.success ? parsed.data : null;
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
