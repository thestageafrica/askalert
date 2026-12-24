/** "Report a mistake" queue, as admin_list_mistake_reports returns it. */
import { z } from 'zod';

export const mistakeReportsSchema = z.array(
  z.object({
    id: z.string(),
    conversation_id: z.string(),
    message_id: z.string().nullable(),
    category: z.string(),
    reporter_role: z.string(),
    note: z.string().nullable(),
    status: z.enum(['open', 'resolved']),
    created_at: z.string(),
    handled_at: z.string().nullable(),
    handled_by_name: z.string().nullable(),
    resolution_note: z.string().nullable(),
    request_ref: z.string().nullable(),
  }),
);
export type MistakeReport = z.infer<typeof mistakeReportsSchema>[number];

const LABELS: Record<string, string> = {
  wrong_amount: 'Wrong amount',
  wrong_information: 'Wrong amount or information',
  inappropriate_message: 'Inappropriate message',
  wrongly_blocked: 'Wrongly blocked or hidden',
  other: 'Something else',
};

export const mistakeLabel = (value: string): string => LABELS[value] ?? 'Something else';
