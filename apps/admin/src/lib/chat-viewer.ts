/** Staff chat viewer: what admin_open_conversation and admin_list_chat_views return. */
import { z } from 'zod';
import { photosSchema } from './chat-photos';

export const VIEW_REASONS = [
  { value: 'report', label: 'A chat or mistake report' },
  { value: 'dispute', label: 'A dispute or claim' },
  { value: 'moderation_flag', label: 'A flag from the message checker' },
  { value: 'support_ticket', label: 'A support ticket' },
  { value: 'safety_check', label: 'Safety check (note required)' },
] as const;
export type ViewReason = (typeof VIEW_REASONS)[number]['value'];

export const reasonLabel = (value: string): string => VIEW_REASONS.find((r) => r.value === value)?.label ?? value;
export const isViewReason = (value: string | null): value is ViewReason => VIEW_REASONS.some((r) => r.value === value);

export const conversationViewSchema = z.object({
  conversation_id: z.string(),
  request_ref: z.string().nullable(),
  buyer_label: z.string(),
  vendor_label: z.string(),
  messages: z.array(
    z.object({
      id: z.string(),
      role: z.string(),
      body: z.string(),
      status: z.string(),
      at: z.string(),
      not_delivered: z.boolean(),
      flag: z.string().nullable(),
      mark: z.string().nullable(),
      photos: photosSchema,
    }),
  ),
});
export type ConversationView = z.infer<typeof conversationViewSchema>;

export const chatViewsSchema = z.object({
  per_hour: z.number(),
  views: z.array(
    z.object({
      id: z.string(),
      staff_id: z.string(),
      staff_name: z.string(),
      conversation_id: z.string(),
      surface: z.string().default('chat_viewer'),
      reason_code: z.string(),
      note: z.string().nullable(),
      case_id: z.string().nullable(),
      message_count: z.number(),
      viewed_at: z.string(),
    }),
  ),
});
export type ChatViews = z.infer<typeof chatViewsSchema>;

const SURFACES: Record<string, string> = {
  chat_viewer: 'Whole chat',
  chat_report: 'Chat report messages',
  reporter_contact: 'Reporter email and phone',
  review_queue: 'Message under review',
};
export const surfaceLabel = (value: string): string => SURFACES[value] ?? value;

export function speakerLabel(role: string, view: Pick<ConversationView, 'buyer_label' | 'vendor_label'>): string {
  if (role === 'buyer') return view.buyer_label;
  if (role === 'vendor') return view.vendor_label;
  if (role === 'admin') return 'AskAlert team';
  return 'AskAlert';
}

export function chatViewerHref(conversationId: string, reason: ViewReason, caseId?: string | null): string {
  const query = new URLSearchParams({ conversation: conversationId, reason });
  if (caseId) query.set('case', caseId);
  return `/chat-viewer/?${query.toString()}`;
}

const ERRORS: Array<[RegExp, string]> = [
  [/permission_denied/, 'Your role cannot open this.'],
  [/rate_limited/, 'You have opened the most chats allowed for one hour. Try again later.'],
  [/case_not_found/, 'No matching report, dispute, flag or ticket was found for this chat.'],
  [/report_not_found|review_not_found/, 'That item is no longer there. Reload the page.'],
  [/conversation_not_found/, 'There is no buyer and vendor chat with that id.'],
  [/reason_has_contact/, 'Do not put phone numbers or emails in the note.'],
  [/reason_(required|length)/, 'Choose a reason. A note, when given, needs 5 to 200 characters.'],
  [/limit_out_of_range/, 'The limit must be between 1 and 500.'],
];

export const viewerErrorText = (message: string | undefined): string =>
  ERRORS.find(([pattern]) => pattern.test(message ?? ''))?.[1] ?? 'Could not do that. Please try again.';
