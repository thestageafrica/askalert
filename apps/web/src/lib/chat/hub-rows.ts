import type { HubConversationItem, HubMessage } from '../app/conversation-remote';
import type { TimelineMessage } from '../app/chat-timeline';
import { chatChip, type ChatRow, type ChatState } from './chat-list';

const STATES = new Set<string>(['quoted', 'awaiting_payment', 'paid', 'cancelled']);

/** One conversation from the server as a list row. */
export function toChatRow(item: HubConversationItem): ChatRow {
  const assistant = item.kind === 'buyer_concierge';
  return {
    id: item.id,
    assistant,
    name: assistant ? 'AskAlert assistant' : item.counterpartName.trim() || (item.myRole === 'vendor' ? 'Buyer' : 'Vendor'),
    photoUrl: item.counterpartAvatarUrl,
    chip: chatChip({ categorySlug: item.categorySlug, serviceSlug: item.serviceSlug, ref: item.requestRef }),
    state: item.stateChip && STATES.has(item.stateChip) ? (item.stateChip as ChatState) : null,
    lastText: item.lastBody ?? '',
    lastKind: item.lastKind,
    lastAt: item.lastAt,
    unread: item.unreadCount,
    pinned: item.pinned,
    archived: item.archived,
  };
}

const FROM: Record<string, TimelineMessage['from']> = { buyer: 'buyer', vendor: 'vendor', admin: 'staff', agent: 'agent', bot: 'agent' };

export function toTimeline(message: HubMessage): TimelineMessage {
  const time = message.created_at ? new Date(message.created_at).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' }) : '';
  return {
    id: message.id, from: FROM[message.sender_role] ?? 'system', text: message.body, at: time, createdAtIso: message.created_at || undefined,
    filtered: message.filtered, photos: message.photos, notice: message.notice, deliveredAt: time,
  };
}
