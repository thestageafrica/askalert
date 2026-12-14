import type { HubConversationItem } from './conversation-remote';
import { chatHref } from './static-nav';
import { webSupabaseEnabled } from '../supabase-browser';
import type { AppRequest } from './types';

/**
 * Where the Chat button on a request goes: the vendor's chat once one is booked, otherwise the
 * AskAlert chat about this request, otherwise the chat list. A request's own `chatId` only exists
 * in the demo data.
 */
export function requestChatHref(
  request: Pick<AppRequest, 'id' | 'status' | 'chatId'>,
  conversations: Array<Pick<HubConversationItem, 'id' | 'kind' | 'requestId'>>,
  live: boolean = webSupabaseEnabled(),
): string {
  if (!live) return chatHref(request.chatId);
  const mine = conversations.filter((c) => c.requestId === request.id);
  const booked = request.status === 'booked' || request.status === 'completed';
  const pick = mine.find((c) => (c.kind === 'buyer_concierge') !== booked) ?? mine[0];
  return pick ? chatHref(pick.id) : '/app/chats/';
}
