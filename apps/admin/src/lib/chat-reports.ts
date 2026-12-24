/** Chat reports: what buyers and vendors flag from the in-app chat, and the team's decision. */
import { z } from 'zod';
import { photosSchema } from './chat-photos';

export const reportRowSchema = z.object({
  id: z.string(),
  status: z.enum(['open', 'reviewing', 'resolved', 'dismissed']),
  category: z.string(),
  reason: z.string(),
  created_at: z.string(),
  reporter_role: z.string().nullable().default(null),
  reporter_name: z.string().nullable().default(null),
  reporter_user_id: z.string().nullable().default(null),
  reporter_business: z.string().nullable().default(null),
  reporter_joined_at: z.string().nullable().default(null),
  reporter_report_count: z.coerce.number().default(1),
  resolution_note: z.string().nullable().default(null),
  resolved_at: z.string().nullable().default(null),
  conversation_id: z.string(),
  conversation_kind: z.string().nullable().default(null),
  request_id: z.string().nullable().default(null),
  request_ref: z.string().nullable().default(null),
});
export type ChatReportRow = z.infer<typeof reportRowSchema>;
export const reportListSchema = z.array(reportRowSchema);

/** The messages of one report, returned only when it is opened with a reason. */
export const openedReportSchema = z.object({
  reported_message: z.string().nullable(),
  recent_messages: z.array(z.object({ id: z.string(), role: z.string(), body: z.string().nullable(), at: z.string(), photos: photosSchema })),
});
export type OpenedReport = z.infer<typeof openedReportSchema>;

export const reporterContactSchema = z.object({ email: z.string().nullable(), phone: z.string().nullable() });
export type ReporterContact = z.infer<typeof reporterContactSchema>;

export type ReportView = 'open' | 'done' | 'all';

export const CATEGORY_LABEL: Record<string, string> = {
  harassment: 'Rude or threatening',
  scam: 'Scam or fake offer',
  contact_sharing: 'Pushing off AskAlert',
  spam: 'Spam',
  inappropriate: 'Inappropriate',
  other: 'Something else',
};

export const categoryLabel = (value: string): string => CATEGORY_LABEL[value] ?? 'Something else';

/** Safety issues first, then the oldest report that is still waiting. */
export function sortReports(rows: ChatReportRow[]): ChatReportRow[] {
  const urgent = new Set(['harassment', 'scam']);
  const waiting = (r: ChatReportRow) => r.status === 'open' || r.status === 'reviewing';
  return [...rows].sort((a, b) => {
    if (waiting(a) !== waiting(b)) return waiting(a) ? -1 : 1;
    if (waiting(a) && urgent.has(a.category) !== urgent.has(b.category)) return urgent.has(a.category) ? -1 : 1;
    return waiting(a) ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at);
  });
}

export function reportErrorText(message: string | undefined): string {
  if (message && /note_required/i.test(message)) return 'Add a short note before closing a report.';
  if (message && /not_authori[sz]ed|permission_denied/i.test(message)) return 'Your role cannot change reports.';
  return 'Could not save that. Please try again.';
}
