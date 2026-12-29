'use client';

import { useCallback, useEffect, useState } from 'react';
import { getActivePlan } from '@askalert/core';
import { Button } from '@askalert/ui';
import { contactLabel } from '../../lib/app/contact-sharing';
import { controlAutopilot, isUuid, listAssistSuggestions, resolveAssistSuggestion, type AssistSuggestionRow } from '../../lib/app/conversation-remote';
import { useMockStore } from '../../lib/app/mock-store';
import { chatNotice } from '../../lib/app/plan-notices';
import { usePlanStore } from '../../lib/app/plan-store';
import { usePublicPrices } from '../../lib/app/public-prices';
import { REPORT_PROBLEM } from '../../lib/app/report-problem';
import { requestHref } from '../../lib/app/static-nav';
import { useAgentModes } from '../../lib/app/use-agent-modes';
import { useContactSharing } from '../../lib/app/use-contact-sharing';
import { useConversations } from '../../lib/app/use-conversations';
import { toChatRow, toTimeline } from '../../lib/chat/hub-rows';
import { useLiveChat } from '../../lib/chat/use-live-chat';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { useChatPeople } from '../chat/chat-people';
import { ChatScreen, type MenuItem } from '../chat/chat-screen';
import { AssistSuggestionCard } from './assist-suggestion-card';
import { AutopilotControls } from './autopilot-controls';
import { BuyerChatList } from './chats-list-view';
import { ReportProblemSheet } from './report-problem-sheet';

const PRIVATE = 'Contact details stay private until payment';

export function ChatView({ chatId }: { chatId: string }) {
  return webSupabaseEnabled() && isUuid(chatId) ? <BuyerChat key={chatId} conversationId={chatId} /> : <DemoChat chatId={chatId} />;
}

function BuyerChat({ conversationId }: { conversationId: string }) {
  const { refresh: refreshPlan, state: plan, walletBalanceMinor } = usePlanStore();
  const prices = usePublicPrices();
  const { conversations } = useConversations('buyer');
  const chat = useLiveChat(conversationId, 'buyer', useCallback(() => void refreshPlan(), [refreshPlan]));
  const [problem, setProblem] = useState<{ messageId: string | null; hidden?: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const item = conversations.find((row) => row.id === conversationId);
  const row = item ? toChatRow(item) : null;
  const relay = item?.kind === 'buyer_vendor';
  const sharingOpen = useContactSharing(relay ? conversationId : null, chat.messages.length);
  const requestId = item?.requestId ?? null;
  const people = useChatPeople({ conversationId, enabled: relay, revision: chat.revision, onNotice: setNotice });
  const { line } = chatNotice({ used: plan.usage.relayedMessages, limit: getActivePlan(plan)?.limits.relayedMessages ?? 0, balanceMinor: walletBalanceMinor, extraPriceMinor: prices?.extra_chat_message_minor ?? null });
  const name = row?.name ?? 'Chat';
  const menu: MenuItem[] = [
    ...(requestId ? [{ label: 'View the request', href: requestHref(requestId) }] : []),
    { label: REPORT_PROBLEM, onSelect: () => setProblem({ messageId: null }) },
    ...people.menu,
  ];
  return (
    <>
      <ChatScreen
        title={name} photoUrl={row?.photoUrl ?? null} assistant={row?.assistant ?? false} chip={row?.chip ?? 'Chat'} state={row?.state ?? null} backHref="/app/chats/" menu={menu}
        action={requestId ? <TakeOver requestId={requestId} /> : null}
        privacy={contactLabel(sharingOpen, PRIVATE)} status={chat.status} onReload={() => void chat.reload()}
        notice={notice ?? (chat.masked ? 'We hid contact details or an address so booking stays on AskAlert.' : null)}
        rail={<BuyerChatList activeId={conversationId} />}
        list={{
          mode: 'buyer', messages: chat.messages.map(toTimeline), peerName: name, peerPhotoUrl: row?.photoUrl ?? null, requestHref: requestId ? requestHref(requestId) : null,
          onReport: relay ? (messageId, hidden) => setProblem({ messageId, hidden }) : undefined, more: chat.more, loadingOlder: chat.loadingOlder, onLoadOlder: () => void chat.loadOlder(),
          outgoing: chat.outgoing, onRetry: chat.retry, onDiscard: chat.discard,
          before: requestId ? <div className="mx-auto mb-3 max-w-md"><AutopilotControls requestId={requestId} /></div> : null,
          after: <Suggestions conversationId={conversationId} revision={chat.revision + chat.messages.length} onNotice={setNotice} />,
        }}
        closed={people.closed}
        composer={{
          onSend: chat.send, cost: chat.cost, refreshCost: chat.refreshCost, allowance: line, quickReplies: ['Any update?', 'Share more detail', 'Thanks'],
          photosAllowed: true, contactsPrivate: relay && !sharingOpen, ready: chat.status === 'ready',
        }}
      />
      {people.sheet}
      <ReportProblemSheet conversationId={conversationId} relay={relay} target={problem} onClose={() => setProblem(null)} onSent={(words) => {
        setProblem(null);
        setNotice(words);
      }} />
    </>
  );
}

/** Take over and Hand back mean something only while Autopilot can act for the buyer. */
function TakeOver({ requestId }: { requestId: string }) {
  const on = useAgentModes()?.autopilot === true;
  const [agent, setAgent] = useState(true);
  if (!on) return null;
  return (
    <Button type="button" variant="secondary" className="shrink-0 px-3 text-xs" onClick={() => {
      void controlAutopilot({ requestId, action: agent ? 'take_over_all' : 'hand_back' }).then((result) => result.ok && setAgent(!agent));
    }}>{agent ? 'Take over' : 'Hand back'}</Button>
  );
}

/** Drafts the assistant suggests, sent only when the buyer says so. */
function Suggestions({ conversationId, revision, onNotice }: { conversationId: string; revision: number; onNotice: (words: string) => void }) {
  const on = useAgentModes()?.assist === true;
  const [rows, setRows] = useState<AssistSuggestionRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void listAssistSuggestions(conversationId, 'pending').then((result) => {
      if (live && 'suggestions' in result) setRows(result.suggestions);
    });
    return () => {
      live = false;
    };
  }, [conversationId, on, revision]);
  if (!on || rows.length === 0) return null;
  return (
    <div className="space-y-3 pt-2">
      {rows.map((suggestion) => (
        <AssistSuggestionCard key={suggestion.id} suggestion={suggestion} busy={busyId === suggestion.id} onResolve={async (input) => {
          setBusyId(suggestion.id);
          const result = await resolveAssistSuggestion({ suggestionId: suggestion.id, action: input.action, editedBody: input.editedBody, skipReason: input.skipReason });
          setBusyId(null);
          if (!result.ok) return onNotice(result.error ?? 'Could not update that draft.');
          setRows((now) => now.filter((r) => r.id !== suggestion.id));
          onNotice(input.action === 'skip' ? 'Skipped. Nothing was sent to the vendor.' : 'Sent as AskAlert assistant.');
        }} />
      ))}
    </div>
  );
}

/** The sample chat shown when the app runs without a database. */
function DemoChat({ chatId }: { chatId: string }) {
  const { getChat, sendChatMessage, markChatRead } = useMockStore();
  const chat = getChat(chatId);
  const unread = chat?.unreadCount ?? 0;
  useEffect(() => {
    if (unread > 0) markChatRead(chatId);
  }, [chatId, markChatRead, unread]);
  if (!chat) {
    return (
      <div className="space-y-4 p-4">
        <h1 className="text-2xl font-extrabold tracking-tight">Chat not found</h1>
        <Button href="/app/chats/">All chats</Button>
      </div>
    );
  }
  return (
    <ChatScreen
      title={chat.vendorAlias} photoUrl={null} assistant={false} chip={chat.missionTag} state={null} backHref="/app/chats/" menu={[{ label: 'View the request', href: requestHref(chat.requestId) }]}
      privacy={PRIVATE} status="ready" onReload={() => undefined} notice={null} rail={<BuyerChatList activeId={chatId} />}
      list={{ mode: 'buyer', messages: chat.messages, peerName: chat.vendorAlias, peerPhotoUrl: null, requestHref: null, more: false, loadingOlder: false, onLoadOlder: () => undefined, outgoing: [], onRetry: () => undefined, onDiscard: () => undefined }}
      composer={{ onSend: (text) => void sendChatMessage(chat.id, text.trim()), cost: null, refreshCost: () => undefined, allowance: null, quickReplies: [], photosAllowed: false, contactsPrivate: true, ready: true }}
    />
  );
}
