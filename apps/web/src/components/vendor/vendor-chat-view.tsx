'use client';

import { useCallback, useState } from 'react';
import { Button } from '@askalert/ui';
import { contactLabel } from '../../lib/app/contact-sharing';
import { isUuid } from '../../lib/app/conversation-remote';
import { usePlanStore } from '../../lib/app/plan-store';
import { REPORT_PROBLEM } from '../../lib/app/report-problem';
import { useContactSharing } from '../../lib/app/use-contact-sharing';
import { useConversations } from '../../lib/app/use-conversations';
import { toChatRow, toTimeline } from '../../lib/chat/hub-rows';
import { useLiveChat } from '../../lib/chat/use-live-chat';
import { useVendorPlanAllowances } from '../../lib/vendor/use-vendor-plan-allowances';
import { ReportProblemSheet } from '../app/report-problem-sheet';
import { useChatPeople } from '../chat/chat-people';
import { ChatScreen, type MenuItem } from '../chat/chat-screen';
import { VendorChatList } from './vendor-chat-inbox';

export function VendorChatView({ conversationId }: { conversationId: string }) {
  if (!isUuid(conversationId)) {
    return (
      <div className="space-y-4 p-4">
        <h1 className="text-3xl font-extrabold tracking-tight">Chat not found</h1>
        <Button href="/vendor/chat/">All chats</Button>
      </div>
    );
  }
  return <VendorChat key={conversationId} conversationId={conversationId} />;
}

function VendorChat({ conversationId }: { conversationId: string }) {
  const { refresh: refreshPlan } = usePlanStore();
  const { chatLine } = useVendorPlanAllowances();
  const { conversations } = useConversations('vendor');
  const chat = useLiveChat(conversationId, 'vendor', useCallback(() => void refreshPlan(), [refreshPlan]));
  const [problem, setProblem] = useState<{ messageId: string | null; hidden?: boolean } | null>(null);
  const [thanks, setThanks] = useState<string | null>(null);
  const item = conversations.find((row) => row.id === conversationId);
  const row = item ? toChatRow(item) : null;
  const sharingOpen = useContactSharing(conversationId, chat.messages.length);
  const people = useChatPeople({ conversationId, enabled: true, revision: chat.revision, onNotice: setThanks });
  const name = row?.name ?? 'Buyer';
  const menu: MenuItem[] = [
    ...(item?.leadId ? [{ label: 'Open the lead', href: `/vendor/leads/?lead=${encodeURIComponent(item.leadId)}` }] : []),
    { label: REPORT_PROBLEM, onSelect: () => setProblem({ messageId: null }) },
    ...people.menu,
  ];
  return (
    <>
      <ChatScreen
        title={name} photoUrl={row?.photoUrl ?? null} assistant={false} chip={row?.chip ?? 'Chat'} state={row?.state ?? null} backHref="/vendor/chat/" menu={menu}
        privacy={contactLabel(sharingOpen, 'Contact details stay private until payment')} status={chat.status} onReload={() => void chat.reload()}
        notice={thanks ?? (chat.masked ? 'We hid contact details or an address in that message.' : null)}
        rail={<VendorChatList activeId={conversationId} />}
        list={{
          mode: 'vendor', messages: chat.messages.map(toTimeline), peerName: name, peerPhotoUrl: row?.photoUrl ?? null, requestHref: null,
          onReport: (messageId, hidden) => setProblem({ messageId, hidden }), more: chat.more, loadingOlder: chat.loadingOlder, onLoadOlder: () => void chat.loadOlder(),
          outgoing: chat.outgoing, onRetry: chat.retry, onDiscard: chat.discard,
        }}
        closed={people.closed}
        composer={{
          onSend: chat.send, cost: chat.cost, refreshCost: chat.refreshCost, allowance: chatLine, quickReplies: ['Send quote', 'Ask for photos', 'Share availability'],
          photosAllowed: true, contactsPrivate: !sharingOpen, ready: chat.status === 'ready',
        }}
      />
      {people.sheet}
      <ReportProblemSheet conversationId={conversationId} relay target={problem} onClose={() => setProblem(null)} onSent={(words) => {
        setProblem(null);
        setThanks(words);
      }} />
    </>
  );
}
