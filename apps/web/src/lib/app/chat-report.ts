import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';

export const REPORT_CATEGORIES = [
  { value: 'harassment', label: 'Rude or threatening' },
  { value: 'scam', label: 'Scam or fake offer' },
  { value: 'contact_sharing', label: 'Pushing to pay or talk off AskAlert' },
  { value: 'spam', label: 'Spam' },
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'other', label: 'Something else' },
] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number]['value'];

/** Plain words for the errors the report function can return. */
function reportError(message: string): string {
  if (/rate_limited/i.test(message)) {
    return 'You have sent a few reports already. Please try again later.';
  }
  if (/not_participant/i.test(message)) {
    return 'You can only report chats you are part of.';
  }
  return 'Could not send the report. Please try again.';
}

export async function submitChatReport(input: {
  conversationId: string;
  category: ReportCategory;
  reason: string;
  messageId?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const client = authClient();
  if (!client) {
    return { ok: false, error: 'Sign in again to send a report.' };
  }
  const { error } = await (client as unknown as SupabaseClient).rpc('conversation_report_abuse', {
    p_conversation_id: input.conversationId,
    p_reason: input.reason.trim().slice(0, 280),
    p_message_id: input.messageId ?? null,
    p_category: input.category,
  });
  return error ? { ok: false, error: reportError(error.message ?? '') } : { ok: true };
}
