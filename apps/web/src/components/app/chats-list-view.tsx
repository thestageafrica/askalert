'use client';

import { useMemo } from 'react';
import { useMockStore } from '../../lib/app/mock-store';
import { markChatInList } from '../../lib/app/conversation-remote';
import { chatHref } from '../../lib/app/static-nav';
import { useConversations } from '../../lib/app/use-conversations';
import type { ChatRow } from '../../lib/chat/chat-list';
import { toChatRow } from '../../lib/chat/hub-rows';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { ChatList } from '../chat/chat-list';

const EMPTY = { title: 'No chats yet', line: 'Tell us what you need. A chat opens here for each request and each vendor.', action: { href: '/app/request/', label: 'Make a request' } };

/** The buyer's chats, on their own page and beside an open chat. */
export function BuyerChatList({ activeId }: { activeId?: string }) {
  const live = webSupabaseEnabled();
  const { chats } = useMockStore();
  const { conversations, loading, failed, refresh } = useConversations('buyer');
  const rows = useMemo<ChatRow[]>(() => live ? conversations.map(toChatRow) : chats.map((chat) => ({
    id: chat.id, assistant: chat.missionTag.startsWith('AskAlert'), name: chat.vendorAlias, photoUrl: null, chip: chat.missionTag, state: null,
    lastText: chat.messages[chat.messages.length - 1]?.text ?? '', lastKind: null, lastAt: null, unread: chat.unreadCount, pinned: false, archived: false,
  })), [live, conversations, chats]);
  return (
    <ChatList rows={rows} loading={live && loading} failed={live && failed} onRetry={refresh} hrefFor={chatHref} activeId={activeId} empty={EMPTY}
      onMark={live ? (id, mark) => void markChatInList(id, 'buyer', mark).then(refresh) : undefined} />
  );
}

export function ChatsListView() {
  return (
    <div className="space-y-4 px-4 pb-6 pt-4 lg:mx-auto lg:max-w-2xl lg:px-0 lg:pt-2">
      <header>
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground lg:text-3xl">Messages</h1>
        <p className="mt-1 text-sm text-muted-foreground">Chats from the app and from WhatsApp are kept together.</p>
      </header>
      <BuyerChatList />
    </div>
  );
}
