'use client';

import { useMemo } from 'react';
import { markChatInList } from '../../lib/app/conversation-remote';
import { vendorChatHref } from '../../lib/app/static-nav';
import { useConversations } from '../../lib/app/use-conversations';
import { toChatRow } from '../../lib/chat/hub-rows';
import { ChatList } from '../chat/chat-list';

const EMPTY = { title: 'No chats yet', line: 'Open a lead and ask the buyer a question. The chat then shows here.', action: { href: '/vendor/leads/', label: 'Open leads' } };

/** The vendor's chats, on their own page and beside an open chat. */
export function VendorChatList({ activeId }: { activeId?: string }) {
  const { conversations, loading, failed, refresh } = useConversations('vendor');
  const rows = useMemo(() => conversations.map(toChatRow), [conversations]);
  return (
    <ChatList rows={rows} loading={loading} failed={failed} onRetry={refresh} hrefFor={vendorChatHref} activeId={activeId} empty={EMPTY}
      onMark={(id, mark) => void markChatInList(id, 'vendor', mark).then(refresh)} />
  );
}

export function VendorChatInbox() {
  return (
    <div className="space-y-5 lg:mx-auto lg:max-w-2xl">
      <header>
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-foreground">Chat</h1>
        <p className="mt-1 text-sm text-muted-foreground">Questions and replies with buyers. Numbers stay hidden until payment.</p>
      </header>
      <VendorChatList />
    </div>
  );
}
