import { z } from 'zod';

export const bookingAppealSchema = z.object({
  id: z.string(),
  booking_id: z.string(),
  by_role: z.enum(['buyer', 'vendor']),
  note: z.string(),
  status: z.enum(['open', 'closed']),
  outcome: z.enum(['changed', 'unchanged']).nullable().optional(),
  decision_note: z.string().nullable().optional(),
  created_at: z.string(),
  decided_at: z.string().nullable().optional(),
  closed_reason: z.string().nullable().optional(),
  decided_on: z.string().nullable().optional(),
});
export type BookingAppeal = z.infer<typeof bookingAppealSchema>;
export const bookingAppealListSchema = z.array(bookingAppealSchema);

export type AppealOutcome = 'changed' | 'unchanged';

export const APPEAL_OUTCOME_LABELS: Record<AppealOutcome, string> = {
  changed: 'Decision changed',
  unchanged: 'Decision stands',
};

export const APPEAL_OUTCOME_HELP: Record<AppealOutcome, string> = {
  changed: 'If the case was a dispute, it opens again for a new decision by someone else. For a visit case, make the change on the Visits screen first.',
  unchanged: 'Nothing changes. The person who appealed is told it was reviewed.',
};

/** "Appeal" after an admin decision, "review request" when nobody decided yet. */
export function appealKind(a: BookingAppeal): 'appeal' | 'review request' {
  return a.decided_on ? 'appeal' : 'review request';
}

/** The values the close form sends. Returns an error text when the note is too short. */
export function buildAppealArgs(
  a: BookingAppeal,
  outcome: AppealOutcome,
  note: string,
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  if (note.trim().length < 10) return { ok: false, error: 'Write a note for the record (at least 10 characters).' };
  return { ok: true, args: { p_appeal_id: a.id, p_outcome: outcome, p_note: note.trim() } };
}
