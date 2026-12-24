import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';

export const MISTAKE_CATEGORIES = [
  { value: 'wrong_amount', label: 'Wrong amount' },
  { value: 'wrong_information', label: 'Wrong information' },
  { value: 'inappropriate_message', label: 'Inappropriate message' },
  { value: 'wrongly_blocked', label: 'My message was wrongly blocked or hidden' },
  { value: 'other', label: 'Something else' },
] as const;

export type MistakeCategory = (typeof MISTAKE_CATEGORIES)[number]['value'];

export const MISTAKE_THANKS = 'Thank you, we will review it.';

export function mistakeErrorText(message: string): string {
  if (/rate_limited/i.test(message)) return 'You have sent a few reports already. Please try again later.';
  if (/not_participant/i.test(message)) return 'You can only report chats you are part of.';
  return 'Could not send the report. Please try again.';
}

export async function submitMistakeReport(input: {
  conversationId: string;
  category: MistakeCategory;
  note: string;
  messageId: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const client = authClient();
  if (!client) return { ok: false, error: 'Sign in again to send a report.' };
  const { error } = await (client as unknown as SupabaseClient).rpc('report_chat_mistake', {
    p_conversation_id: input.conversationId,
    p_category: input.category,
    p_message_id: input.messageId,
    p_note: input.note.trim().slice(0, 280) || null,
  });
  return error ? { ok: false, error: mistakeErrorText(error.message ?? '') } : { ok: true };
}
