'use client';

import { humanize } from '../../lib/app/humanize';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { countThreadImages, prepareChatImage } from '../../lib/app/chat-media';
import { useMockStore } from '../../lib/app/mock-store';
import { usePlanStore } from '../../lib/app/plan-store';
import { requestHref } from '../../lib/app/static-nav';
import { useChatLive } from '../../lib/app/use-chat-live';
import { useConversationHub } from '../../lib/app/use-conversation-hub';
import {
  controlAutopilot,
  hubMarkRead,
  isUuid,
  listAssistSuggestions,
  resolveAssistSuggestion,
  type AssistSuggestionRow,
} from '../../lib/app/conversation-remote';
import { useConversations } from '../../lib/app/use-conversations';
import { Avatar } from './avatar';
import { ChatBubble, ChatDayPill } from './chat-bubble';
import { ChatBackButton } from './chat-back-button';
import { ChatReportSheet } from './chat-report-sheet';
import { MistakeReportSheet } from './mistake-report-sheet';
import { MISTAKE_THANKS } from '../../lib/app/mistake-report';
import { PendingPhotoStrip, PhotoPickButton, useChatPhotoDraft } from './chat-photos';
import { AssistSuggestionCard } from './assist-suggestion-card';
import { AutopilotControls } from './autopilot-controls';
import { buildChatTimeline, type TimelineMessage } from '../../lib/app/chat-timeline';
import { askSummaryPreview } from '../../lib/format-ask-summary';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import type { ChatMessage } from '../../lib/app/types';

export function ChatView({ chatId }: { chatId: string }) {
  const {
    chats,
    getChat,
    getRequest,
    toggleAgentControl,
    sendChatMessage,
    markChatRead,
    account,
    addSavedReply,
  } = useMockStore();
  const { consume, check, refresh: refreshPlan, state: planState } = usePlanStore();
  const mockChat = getChat(chatId);
  const hubConversationId = isUuid(chatId) ? chatId : null;
  const [reportOpen, setReportOpen] = useState(false);
  const [reportThanks, setReportThanks] = useState(false);
  const [mistake, setMistake] = useState<{ messageId: string | null } | null>(null);
  const [mistakeSent, setMistakeSent] = useState(false);
  const liveRevision = useChatLive(hubConversationId ?? chatId);

  // Use mode-aware RPC — only returns conversations where this user is the buyer.
  const { conversations: hubConversations, refresh: refreshConversations } = useConversations(
    hubConversationId && webSupabaseEnabled() ? 'buyer' : 'buyer',
  );
  const hubRows = hubConversationId && webSupabaseEnabled() ? hubConversations : null;

  const hubMeta = hubConversationId
    ? (() => {
        const row = hubConversations.find((item) => item.id === hubConversationId);
        if (!row) return null;
        return {
          title: row.counterpartName,
          photoUrl: row.counterpartAvatarUrl,
          missionTag:
            row.kind === 'buyer_concierge'
              ? row.requestRef
                ? `AskAlert · ${row.requestRef}`
                : 'AskAlert assistant'
              : row.categorySlug
                ? row.categorySlug.replace(/-/g, ' ')
                : 'Vendor chat',
          requestId: row.requestId,
          relay: row.kind === 'buyer_vendor',
        };
      })()
    : null;

  // Refresh conversation list when live revision changes.
  useEffect(() => {
    if (hubConversationId && webSupabaseEnabled()) {
      refreshConversations();
    }
  }, [hubConversationId, liveRevision, refreshConversations]);

  // Mark read in buyer mode when the hub is ready.
  const hub = useConversationHub({
    conversationId: hubConversationId,
    requestId: mockChat?.requestId,
    vendorProfileId: mockChat?.vendorProfileId,
    revision: liveRevision,
  });

  const [draft, setDraft] = useState('');
  const [hubAgentInControl, setHubAgentInControl] = useState(true);
  const [planNotice, setPlanNotice] = useState<string | null>(null);
  const [maskNotice, setMaskNotice] = useState(false);
  const [compare, setCompare] = useState(false);
  const [assistSuggestions, setAssistSuggestions] = useState<AssistSuggestionRow[]>([]);
  const [assistBusyId, setAssistBusyId] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [pendingMedia, setPendingMedia] = useState<
    Array<{ id: string; mime: 'image/jpeg' | 'image/png' | 'image/webp'; url: string; bytes: number }>
  >([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const photoDraft = useChatPhotoDraft(hubConversationId, () => {
    void hub.refreshMessages();
  });

  const chat = useMemo(() => {
    if (mockChat) {
      return mockChat;
    }
    if (!hubConversationId) {
      return undefined;
    }
    return {
      id: hubConversationId,
      requestId: hubMeta?.requestId ?? '',
      vendorProfileId: undefined as string | undefined,
      vendorAlias: hubMeta?.title ?? 'Conversation',
      missionTag: hubMeta?.missionTag ?? 'AskAlert',
      unreadCount: 0,
      typing: false,
      agentInControl: hubAgentInControl,
      messages: [] as ChatMessage[],
    };
  }, [mockChat, hubConversationId, hubMeta, hubAgentInControl]);

  const request = chat?.requestId ? getRequest(chat.requestId) : undefined;

  useEffect(() => {
    if (chat) {
      markChatRead(chat.id);
    }
  }, [chat, markChatRead]);

  // Mark read in buyer mode whenever new messages arrive.
  useEffect(() => {
    if (hub.ready && hub.conversationId) {
      void hubMarkRead(hub.conversationId, 'buyer');
    }
  }, [hub.ready, hub.conversationId, hub.hubMessages.length]);

  useEffect(() => {
    if (!hubConversationId || !webSupabaseEnabled()) {
      setAssistSuggestions([]);
      return;
    }
    let cancelled = false;
    void listAssistSuggestions(hubConversationId, 'pending').then((result) => {
      if (cancelled || !('suggestions' in result)) {
        return;
      }
      setAssistSuggestions(result.suggestions);
    });
    return () => {
      cancelled = true;
    };
  }, [hubConversationId, liveRevision, hub.hubMessages.length]);

  const timelineMessages = useMemo((): TimelineMessage[] => {
    if (hub.ready) {
      return hub.hubMessages.map((message) => ({
        id: message.id,
        from:
          message.sender_role === 'buyer'
            ? 'buyer'
            : message.sender_role === 'vendor'
              ? 'vendor'
              : message.sender_role === 'admin'
                ? 'staff'
                : message.sender_role === 'agent' || message.sender_role === 'bot'
                  ? 'agent'
                  : 'system',
        text: message.body ?? '',
        at: message.created_at
          ? new Date(message.created_at).toLocaleTimeString('en-NG', {
              hour: '2-digit',
              minute: '2-digit',
            })
          : '',
        createdAtIso: message.created_at ?? undefined,
        filtered: message.filtered,
        photos: message.photos,
        notice: message.notice,
      }));
    }
    return chat?.messages ?? [];
  }, [hub.ready, hub.hubMessages, chat?.messages]);

  const timeline = useMemo(() => buildChatTimeline(timelineMessages), [timelineMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [timeline.length, chat?.typing]);

  const imageCount = useMemo(() => {
    if (!chat) {
      return 0;
    }
    return countThreadImages(chat.messages.map((message) => message.media?.length ?? 0));
  }, [chat]);

  const allowancePreview = check('relay_message');
  const relayLimit = allowancePreview.limit ?? 0;
  const relayRemaining = allowancePreview.remaining ?? Math.max(0, relayLimit - (planState.usage.relayedMessages ?? 0));
  const remainingHint =
    allowancePreview.outcome === 'warn_at_80'
      ? `${allowancePreview.reason} ${allowancePreview.nextStep}`
      : allowancePreview.outcome === 'block'
        ? `${allowancePreview.reason} ${allowancePreview.nextStep}`
        : relayLimit > 0
          ? `${relayRemaining} of ${relayLimit} messages left`
          : null;

  if (!chat) {
    return (
      <div className="p-4">
        <AppHeader title="Chat not found" subtitle="Open a request to continue the thread." />
        <Button href="/app/chats" className="mt-6">
          All chats
        </Button>
      </div>
    );
  }

  const isLiveHub = Boolean(hubConversationId && hub.ready && webSupabaseEnabled());

  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed && pendingMedia.length === 0 && photoDraft.pending.length === 0) {
      return;
    }
    if (hub.ready && hubConversationId && photoDraft.pending.length > 0) {
      void photoDraft.send(trimmed).then((sent) => {
        if (sent) {
          setDraft('');
          void refreshPlan();
        }
      });
      return;
    }
    void (async () => {
      // Hub path meters on the server via conversation_send — do not double-charge.
      if (hub.ready && pendingMedia.length === 0) {
        const result = await hub.sendHubMessage(trimmed);
        if (!result.ok) {
          setPlanNotice(
            result.error ?? 'Could not send. Check your relay allowance and try again.',
          );
          return;
        }
        setMaskNotice(Boolean(result.filtered));
        setDraft('');
        setMediaError(null);
        setPlanNotice(null);
        void refreshPlan();
        return;
      }
      const entitlement = await consume('relay_message');
      if (entitlement.blocked && entitlement.decision.outcome === 'block') {
        setPlanNotice(`${entitlement.decision.reason} ${entitlement.decision.nextStep}`);
        return;
      }
      if (entitlement.decision.outcome === 'warn_at_80') {
        setPlanNotice(`${entitlement.decision.reason} ${entitlement.decision.nextStep}`);
      } else {
        setPlanNotice(null);
      }
      finishLocalSend(trimmed);
    })();
  };

  const finishLocalSend = (trimmed: string) => {
    if (hub.ready && pendingMedia.length === 0) {
      return;
    }

    const result = sendChatMessage(chat.id, trimmed || 'Photo attached', {
      from: 'buyer',
      media: pendingMedia.length ? pendingMedia : undefined,
    });
    setMaskNotice(Boolean(result?.masked));
    setDraft('');
    setPendingMedia([]);
    setMediaError(null);
  };

  const onPickPhoto = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    const prepared = await prepareChatImage(file, imageCount + pendingMedia.length);
    if (!prepared.ok) {
      setMediaError(prepared.error);
      return;
    }
    setMediaError(null);
    setPendingMedia((current) => [
      ...current,
      {
        id: `img_${Date.now()}`,
        mime: prepared.image.mime,
        url: prepared.image.url,
        bytes: prepared.image.bytes,
      },
    ]);
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-surface-subtle lg:h-[calc(100vh-8rem)] lg:grid lg:grid-cols-[minmax(15rem,0.75fr)_minmax(0,1.5fr)_minmax(15rem,0.8fr)] lg:gap-4 lg:overflow-visible lg:bg-transparent lg:px-0">
      <aside className="hidden overflow-hidden rounded-[1.5rem] border border-border/60 bg-card lg:block">
        <div className="border-b border-border/70 px-4 py-3">
          <p className="text-sm font-extrabold text-foreground">Messages</p>
          <p className="text-xs text-muted-foreground">Private until you book</p>
        </div>
        <div className="aa-scroll max-h-[calc(100vh-12rem)] space-y-2 overflow-y-auto p-3">
          {(hubRows
            ? hubRows.map((item) => ({
                id: item.id,
                vendorAlias: item.counterpartName,
                photoUrl: item.counterpartAvatarUrl,
                missionTag:
                  item.kind === 'buyer_concierge'
                    ? item.requestRef
                      ? `AskAlert · ${item.requestRef}`
                      : 'Per request'
                    : item.categorySlug
                      ? item.categorySlug.replace(/-/g, ' ')
                      : 'Vendor chat',
                lastText: item.lastBody,
                unread: item.unreadCount,
              }))
            : chats.map((item) => ({
                id: item.id,
                vendorAlias: item.vendorAlias,
                photoUrl: null as string | null,
                missionTag: item.missionTag,
                lastText: null as string | null,
                unread: item.unreadCount ?? 0,
              }))
          ).map((row) => {
            const active = row.id === chat.id;
            const isAssistantRow = row.missionTag.startsWith('AskAlert');
            return (
              <a
                key={row.id}
                href={`/app/chat/open/?id=${encodeURIComponent(row.id)}`}
                className={cn(
                  'flex min-h-14 items-center gap-3 rounded-2xl border px-3 py-2 transition',
                  active
                    ? 'border-orange-500/35 bg-gradient-to-r from-orange-500/12 to-transparent shadow-sm'
                    : 'border-transparent hover:border-border/70 hover:bg-card-muted',
                )}
              >
                <Avatar
                  name={row.vendorAlias ?? 'AskAlert'}
                  kind={isAssistantRow ? 'assistant' : 'user'}
                  photoUrl={row.photoUrl}
                  size="md"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-bold">{row.vendorAlias}</p>
                    {row.unread > 0 ? (
                      <span className="size-2 shrink-0 rounded-full bg-orange-500" aria-hidden />
                    ) : null}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{row.missionTag}</p>
                  {row.lastText ? (
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground/80">
                      {askSummaryPreview(row.lastText, 56)}
                    </p>
                  ) : null}
                </div>
              </a>
            );
          })}
        </div>
      </aside>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:rounded-[1.5rem] lg:border lg:border-border/60 lg:bg-card">
      <div className="lg:hidden">
        {isLiveHub ? (
          <div className="flex w-full items-center gap-2 border-b border-border/70 bg-card px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <ChatBackButton href="/app/chats/" label="Back to messages" />
            <Avatar
              name={chat.vendorAlias}
              kind={hubMeta?.missionTag?.startsWith('AskAlert') ? 'assistant' : 'user'}
              photoUrl={hubMeta?.photoUrl}
              size="md"
              className="shrink-0"
            />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-extrabold text-foreground">{chat.vendorAlias}</span>
              <span className="truncate text-xs text-muted-foreground">{chat.missionTag}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {hubMeta?.requestId ? (
                <Button href={requestHref(hubMeta.requestId)} variant="secondary" className="min-h-9 text-xs">
                  Request
                </Button>
              ) : null}
              <Button
                variant="secondary"
                className="min-h-9 text-xs"
                onClick={() => {
                  const requestId = hubMeta?.requestId;
                  if (isLiveHub && requestId && webSupabaseEnabled()) {
                    void controlAutopilot({
                      requestId,
                      action: chat.agentInControl ? 'take_over_all' : 'hand_back',
                    }).then((result) => {
                      if (result.ok) {
                        setHubAgentInControl(!chat.agentInControl);
                      }
                    });
                    return;
                  }
                  setHubAgentInControl((value) => !value);
                }}
              >
                {chat.agentInControl ? 'Take over' : 'Hand back'}
              </Button>
            </div>
          </div>
        ) : (
          <AppHeader
            title={chat.vendorAlias}
            subtitle={chat.missionTag}
            action={
              <div className="flex items-center gap-2">
                {request ? (
                  <Button
                    variant="ghost"
                    className="border-surface/25 bg-surface/10 text-surface hover:bg-surface/15"
                    onClick={() => setCompare((value) => !value)}
                  >
                    {compare ? 'Hide compare' : 'Compare quotes'}
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  className="border-surface/25 bg-surface/10 text-surface hover:bg-surface/15"
                  onClick={() => toggleAgentControl(chat.id)}
                >
                  {chat.agentInControl ? 'Take over' : 'Hand back to AskAlert'}
                </Button>
              </div>
            }
          />
        )}
      </div>
      <div className="hidden items-center justify-between gap-3 border-b border-border/70 px-4 py-3 lg:flex">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar
            name={chat.vendorAlias}
            kind={hubMeta?.missionTag?.startsWith('AskAlert') ? 'assistant' : 'user'}
            photoUrl={hubMeta?.photoUrl}
            size="md"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-extrabold text-foreground">{chat.vendorAlias}</p>
            <p className="truncate text-xs text-muted-foreground">{chat.missionTag}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isLiveHub && hubMeta?.requestId ? (
            <Button href={requestHref(hubMeta.requestId)} variant="secondary" className="min-h-10 text-xs">
              Open request
            </Button>
          ) : null}
          <Button
            variant="secondary"
            className="min-h-10 text-xs"
            onClick={() => {
              const requestId = hubMeta?.requestId;
              if (isLiveHub && requestId && webSupabaseEnabled()) {
                void controlAutopilot({
                  requestId,
                  action: chat.agentInControl ? 'take_over_all' : 'hand_back',
                }).then((result) => {
                  if (result.ok) {
                    setHubAgentInControl(!chat.agentInControl);
                  }
                });
                return;
              }
              if (isLiveHub) {
                setHubAgentInControl((value) => !value);
                return;
              }
              toggleAgentControl(chat.id);
            }}
          >
            {chat.agentInControl ? 'Take over' : 'Hand back'}
          </Button>
        </div>
      </div>

      <div className="aa-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-3 lg:px-4 lg:py-4 bg-[radial-gradient(90%_40%_at_50%_0%,_color-mix(in_srgb,var(--orange-500)_8%,transparent),_transparent_55%)]">
        {isLiveHub && hubMeta?.requestId ? (
          <div className="mx-auto mb-3 max-w-md">
            <AutopilotControls requestId={hubMeta.requestId} />
          </div>
        ) : null}
        <p className="mx-auto max-w-md rounded-full border border-dashed border-border/80 bg-card/90 px-3 py-1.5 text-center text-[11px] font-semibold text-muted-foreground">
          Contact details stay private until you book
        </p>

        {compare && request ? (
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[28rem] text-left text-sm">
              <thead className="bg-card-muted text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Vendor</th>
                  <th className="px-3 py-2">Price</th>
                  <th className="px-3 py-2">Rating</th>
                </tr>
              </thead>
              <tbody>
                {request.quotes.map((quote) => (
                  <tr key={quote.id} className="border-t border-border">
                    <td className="px-3 py-3 font-semibold">{quote.vendorAlias}</td>
                    <td className="px-3 py-3">{formatNaira(createMoney(quote.priceMinor))}</td>
                    <td className="px-3 py-3">
                      {quote.rating != null ? quote.rating.toFixed(1) : 'New'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {timeline.map((item) =>
          item.kind === 'day' ? (
            <ChatDayPill key={item.key} label={item.label} />
          ) : (
            <ChatBubble
              key={item.key}
              message={item.message}
              group={item.group === 'start' ? 'start' : item.group === 'middle' ? 'middle' : item.group === 'end' ? 'end' : 'single'}
              showSender={item.showSender}
              peerName={chat.vendorAlias}
              peerPhotoUrl={hubMeta?.photoUrl}
              requestHref={hubMeta?.requestId ? requestHref(hubMeta.requestId) : null}
              onReportMistake={hubMeta?.relay && isUuid(item.message.id) ? (messageId) => setMistake({ messageId }) : undefined}
            />
          ),
        )}

        {chat.typing ? (
          <p className="text-xs font-medium text-muted-foreground">{chat.vendorAlias} is typing…</p>
        ) : null}
        {assistSuggestions.length > 0 ? (
          <div className="space-y-3 pt-2">
            {assistSuggestions.map((suggestion) => (
              <AssistSuggestionCard
                key={suggestion.id}
                suggestion={suggestion}
                busy={assistBusyId === suggestion.id}
                onResolve={async (input) => {
                  setAssistBusyId(suggestion.id);
                  const result = await resolveAssistSuggestion({
                    suggestionId: suggestion.id,
                    action: input.action,
                    editedBody: input.editedBody,
                    skipReason: input.skipReason,
                  });
                  setAssistBusyId(null);
                  if (!result.ok) {
                    setPlanNotice(result.error ?? 'Could not update that draft.');
                    return;
                  }
                  setAssistSuggestions((rows) => rows.filter((row) => row.id !== suggestion.id));
                  setPlanNotice(
                    input.action === 'skip'
                      ? 'Skipped — nothing was sent to the vendor.'
                      : 'Sent as AskAlert assistant.',
                  );
                }}
              />
            ))}
          </div>
        ) : null}
        <div ref={bottomRef} />
      </div>

      {maskNotice ? (
        <p className="shrink-0 border-t border-orange-500/20 bg-orange-500/5 px-4 py-2 text-xs font-semibold text-orange-text" role="status">
          We hid contact details or an address so booking stays on AskAlert.
        </p>
      ) : null}
      {planNotice ? (
        <div className="shrink-0 flex items-center justify-between gap-2 border-t border-orange-500/30 bg-orange-500/8 px-3 py-2 text-xs font-medium text-foreground" role="status">
          <span>{planNotice}</span>
          <Link href="/app/plan" className="shrink-0 font-bold text-orange-text underline">
            Your plan
          </Link>
        </div>
      ) : null}
      {remainingHint && !planNotice ? (
        <p className="shrink-0 px-4 pb-1 pt-1.5 text-[11px] text-muted-foreground" aria-live="polite">
          {remainingHint}
        </p>
      ) : null}

      <div className="shrink-0 space-y-2 border-t border-border/70 bg-card/95 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur lg:bg-card lg:px-4 lg:pb-3">
        <PendingPhotoStrip items={photoDraft.pending} onRemove={photoDraft.remove} sending={photoDraft.sending} />
        {photoDraft.error ? <p className="text-xs font-medium text-warning" role="alert">{photoDraft.error}</p> : null}
        {pendingMedia.length ? (
          <div className="flex gap-2 overflow-x-auto">
            {pendingMedia.map((item) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={item.id}
                src={item.url}
                alt="Pending attachment"
                className="h-16 w-16 rounded-xl object-cover"
              />
            ))}
          </div>
        ) : null}
        {mediaError ? (
          <p className="text-xs font-medium text-warning">{mediaError}</p>
        ) : null}
        <div className="flex gap-2 overflow-x-auto pb-0.5 lg:pb-1">
          {(isLiveHub
            ? ['Any update?', 'Share more detail', 'Thanks']
            : account.savedReplies
          ).map((reply) => (
            <button
              key={reply}
              type="button"
              className="min-h-9 shrink-0 rounded-full border border-border/70 bg-surface-subtle px-3.5 text-xs font-semibold text-foreground transition hover:border-orange-500/50 hover:bg-orange-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              onClick={() => send(reply)}
            >
              {reply}
            </button>
          ))}
          {!isLiveHub ? (
            <button
              type="button"
              className="min-h-9 shrink-0 rounded-full border border-border/70 bg-surface-subtle px-3.5 text-xs font-semibold text-foreground transition hover:border-orange-500/50 hover:bg-orange-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              onClick={() => {
                void (async () => {
                  const entitlement = await consume('send_whatsapp');
                  if (entitlement.blocked && entitlement.decision.outcome === 'block') {
                    setPlanNotice(
                      `${entitlement.decision.reason} ${entitlement.decision.nextStep}`,
                    );
                    return;
                  }
                  setPlanNotice(
                    'WhatsApp chat is unlocked on your plan. Keep using in-app chat for now.',
                  );
                })();
              }}
            >
              WhatsApp
            </button>
          ) : null}
        </div>
        <form
          className="flex items-end gap-1.5 rounded-[1.75rem] border border-border/70 bg-surface-subtle/80 p-1.5 shadow-sm transition focus-within:border-orange-500/50 focus-within:ring-2 focus-within:ring-orange-500/25"
          onSubmit={(event) => {
            event.preventDefault();
            send(draft);
          }}
        >
          {isLiveHub ? (
            <PhotoPickButton onPick={photoDraft.add} disabled={photoDraft.sending || photoDraft.full} />
          ) : (
            <>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(event) => {
                void onPickPhoto(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <button
              type="button"
              className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-orange-500/10 hover:text-orange-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              onClick={() => fileRef.current?.click()}
              aria-label="Attach photo"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="M4 15.5A2.5 2.5 0 0 1 6.5 13h11a2.5 2.5 0 0 1 2.5 2.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.5ZM8 7h8M12 4v6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
            </>
          )}
          <textarea
            ref={textareaRef}
            rows={1}
            aria-label="Message"
            placeholder={isLiveHub ? 'Message AskAlert…' : 'Type a message'}
            className="min-h-11 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-2.5 text-[15px] leading-relaxed text-foreground placeholder:text-muted-foreground/80 focus:outline-none"
            style={{ maxHeight: '8rem' }}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              const el = event.target;
              el.style.height = 'auto';
              el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                send(draft);
              }
            }}
          />
          <button
            type="submit"
            disabled={photoDraft.sending || (!draft.trim() && pendingMedia.length === 0 && photoDraft.pending.length === 0)}
            className="flex size-11 shrink-0 items-center justify-center rounded-full bg-orange-500 text-navy-900 shadow-[0_4px_14px_color-mix(in_srgb,var(--orange-500)_40%,transparent)] transition hover:bg-orange-400 active:scale-95 disabled:bg-border disabled:text-muted-foreground disabled:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            aria-label="Send message"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </form>
        {isLiveHub && hubConversationId ? (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              className="min-h-9 rounded-xl px-2 text-xs font-bold text-muted-foreground transition hover:text-orange-text"
              onClick={() => setReportOpen(true)}
            >
              Report abuse
            </button>
            {hubMeta?.relay ? (
              <button type="button" className="min-h-11 rounded-xl px-2 text-xs font-bold text-muted-foreground transition hover:text-orange-text" onClick={() => setMistake({ messageId: null })}>
                Report a mistake
              </button>
            ) : null}
            {mistakeSent ? (
              <span className="text-xs font-semibold text-foreground" role="status">
                {MISTAKE_THANKS}
              </span>
            ) : null}
            {reportThanks ? (
              <span className="text-xs font-semibold text-foreground" role="status">
                Thanks. Our team will review this chat.
              </span>
            ) : null}
          </div>
        ) : null}
        {draft.trim().length > 8 ? (
          <button
            type="button"
            className="text-xs font-semibold text-muted-foreground underline"
            onClick={() => addSavedReply(draft)}
          >
            Save as quick reply
          </button>
        ) : null}
      </div>
      {hubConversationId ? (
        <MistakeReportSheet
          conversationId={hubConversationId}
          target={mistake}
          onClose={() => setMistake(null)}
          onSent={() => {
            setMistake(null);
            setMistakeSent(true);
          }}
        />
      ) : null}
      {hubConversationId ? (
        <ChatReportSheet
          conversationId={hubConversationId}
          open={reportOpen}
          onClose={() => setReportOpen(false)}
          onSent={() => {
            setReportOpen(false);
            setReportThanks(true);
          }}
        />
      ) : null}
      </div>

      <aside className="aa-scroll hidden space-y-4 overflow-y-auto rounded-[1.5rem] border border-border/60 bg-card p-4 lg:block">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Request</p>
          <p className="mt-1 text-sm font-extrabold text-foreground">
            {request?.title ?? hubMeta?.missionTag ?? chat.missionTag}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {request
              ? `${request.quotes.length} quotes · ${humanize(request.status)}`
              : hubMeta?.requestId
                ? 'Linked to your open ask'
                : 'Concierge chat'}
          </p>
          {request ? (
            <Button href={requestHref(request.id)} variant="secondary" className="mt-3 w-full min-h-10 text-xs">
              Open request
            </Button>
          ) : hubMeta?.requestId ? (
            <Button
              href={requestHref(hubMeta.requestId)}
              variant="secondary"
              className="mt-3 w-full min-h-10 text-xs"
            >
              Open request
            </Button>
          ) : null}
        </div>
        <div className="border-t border-border/70 pt-4">
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">
            {isLiveHub ? 'Assistant' : 'Vendor'}
          </p>
          <p className="mt-1 text-sm font-extrabold text-foreground">
            {isLiveHub ? 'AskAlert concierge' : chat.vendorAlias}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            We mask phone and email so you can book safely on AskAlert.
          </p>
        </div>
        {request && request.quotes.length > 0 ? (
          <div className="border-t border-border/70 pt-4">
            <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Compare</p>
            <ul className="mt-2 space-y-2">
              {request.quotes.slice(0, 3).map((quote) => (
                <li
                  key={quote.id}
                  className="rounded-xl border border-border/60 bg-card-muted px-3 py-2 text-xs"
                >
                  <span className="font-bold text-foreground">{quote.vendorAlias}</span>
                  <span className="mt-0.5 block text-muted-foreground">
                    {formatNaira(createMoney(quote.priceMinor))}
                    {quote.rating != null ? ` · ${quote.rating.toFixed(1)}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </aside>
    </div>
  );
}
