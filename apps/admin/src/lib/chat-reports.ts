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
  /** 'auto': several different people blocked or reported the same person. */
  source: z.enum(['app', 'whatsapp', 'auto']).default('app'),
  reported_role: z.string().nullable().default(null),
  reported_known: z.boolean().default(false),
  reported_has_account: z.boolean().default(false),
  reported_business: z.string().nullable().default(null),
  reported_name: z.string().nullable().default(null),
  chat_paused_until: z.string().nullable().default(null),
  warnings: z.coerce.number().default(0),
  people_count: z.coerce.number().default(0),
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

/** What each action on the reported person does, said before and after. */
export const PERSON_ACTIONS = {
  warn: { label: 'Warn', done: 'Warning sent. It is recorded.' },
  restrict: { label: 'Pause chat', done: 'Their chat is paused. It is recorded.' },
  lift: { label: 'Lift the pause', done: 'They can chat again. It is recorded.' },
} as const;
export type PersonAction = keyof typeof PERSON_ACTIONS;

export const reportedName = (row: ChatReportRow): string => row.reported_business ?? row.reported_name ?? (row.reported_role === 'vendor' ? 'A vendor' : 'A buyer');

/** Days from the form: empty means the usual length, null means it cannot be used. */
export function pauseDays(typed: string): { ok: true; days: number | null } | { ok: false } {
  const clean = typed.trim();
  if (!clean) return { ok: true, days: null };
  const days = Number(clean);
  return Number.isInteger(days) && days >= 1 && days <= 90 ? { ok: true, days } : { ok: false };
}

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
  if (message && /no_account/i.test(message)) return 'This person has no account, so a warning cannot reach them. You can pause their chat instead.';
  if (message && /not_paused/i.test(message)) return 'Their chat is not paused any more. Reload the list.';
  if (message && /invalid_days/i.test(message)) return 'Use between 1 and 90 days.';
  if (message && /not_authori[sz]ed|permission_denied/i.test(message)) return 'Ask a super admin';
  return 'Could not save that. Please try again.';
}
