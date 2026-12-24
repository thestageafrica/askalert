import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';

/** Shown once the booking in this chat is paid and active. */
export const BOOKED_SHARING_LABEL = 'Booked. Address and phone number can now be shared in this chat.';

export const contactLabel = (open: boolean, privateText: string): string => (open ? BOOKED_SHARING_LABEL : privateText);

/** Asks the database, which holds the one booking-state rule. Anything unclear reads as private. */
export async function fetchContactSharing(conversationId: string): Promise<boolean> {
  const client = authClient();
  if (!client) return false;
  const { data, error } = await (client as unknown as SupabaseClient).rpc('conversation_contact_sharing', {
    p_conversation_id: conversationId,
  });
  return !error && (data as { open?: unknown } | null)?.open === true;
}
