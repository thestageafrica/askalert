/** Blocking a person in a chat, and what each side may still do. The database decides; this only asks and shows. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';

export const talkSchema = z.object({
  state: z.enum(['open', 'blocked_by_me', 'unavailable', 'paused']),
  until: z.string().nullable(),
});
export type TalkState = z.infer<typeof talkSchema>;

export const blockedPersonSchema = z.object({
  id: z.string(),
  conversation_id: z.string().nullable(),
  mode: z.enum(['buyer', 'vendor']),
  blocked_at: z.string(),
  name: z.string().nullable(),
  about: z.string().nullable(),
});
export type BlockedPerson = z.infer<typeof blockedPersonSchema>;

export const OPEN_TALK: TalkState = { state: 'open', until: null };
export const NOT_AVAILABLE = 'This person is not available to chat.';
export const BLOCKED_BY_YOU = 'You blocked this person. Unblock to chat again.';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', timeZone: 'Africa/Lagos' });

/** The line shown in place of the message box, or null when the person can write. */
export function talkLine(talk: TalkState): string | null {
  if (talk.state === 'blocked_by_me') return BLOCKED_BY_YOU;
  if (talk.state === 'unavailable') return NOT_AVAILABLE;
  if (talk.state === 'paused') {
    return `Your chat is paused by our team${talk.until ? ` until ${day(talk.until)}` : ''}. Your bookings and payments continue. Contact us from Help if this is a mistake.`;
  }
  return null;
}

/** The same words when a message was refused. */
export function peopleRefusal(raw: string): string | null {
  if (/chat_unavailable/.test(raw)) return NOT_AVAILABLE;
  if (/chat_blocked_by_you/.test(raw)) return BLOCKED_BY_YOU;
  if (/chat_sender_paused/.test(raw)) return talkLine({ state: 'paused', until: null });
  return null;
}

/** Who a blocked row is, in words the person already saw in their chat. */
export const blockedName = (row: BlockedPerson): string => row.name ?? (row.mode === 'vendor' ? 'A buyer' : 'A vendor');

async function call(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: string | null }> {
  const client = authClient();
  if (!client) return { data: null, error: 'no_client' };
  const { data, error } = await (client as unknown as SupabaseClient).rpc(fn, args);
  return { data, error: error ? (error.message ?? 'failed') : null };
}

/** Anything unclear reads as open: the send itself is still checked. */
export async function fetchTalk(conversationId: string): Promise<TalkState> {
  const { data } = await call('chat_talk_state', { p_conversation_id: conversationId });
  const parsed = talkSchema.safeParse(data);
  return parsed.success ? parsed.data : OPEN_TALK;
}

export async function setBlocked(conversationId: string, on: boolean): Promise<{ ok: true; talk: TalkState } | { ok: false; error: string }> {
  const { data, error } = await call('chat_block_set', { p_conversation_id: conversationId, p_on: on });
  const parsed = talkSchema.safeParse(data);
  if (!error && parsed.success) return { ok: true, talk: parsed.data };
  if (error && /block_limit/.test(error)) return { ok: false, error: 'You have blocked several people today. Try again tomorrow, or contact us from Help.' };
  return { ok: false, error: `Could not ${on ? 'block' : 'unblock'} this person. Please try again.` };
}

export async function listBlocked(): Promise<BlockedPerson[] | null> {
  const { data, error } = await call('chat_blocked_list', {});
  const parsed = z.array(blockedPersonSchema).safeParse(data);
  return !error && parsed.success ? parsed.data : null;
}

export async function removeBlock(id: string): Promise<boolean> {
  const { error } = await call('chat_block_remove', { p_block_id: id });
  return error === null;
}
