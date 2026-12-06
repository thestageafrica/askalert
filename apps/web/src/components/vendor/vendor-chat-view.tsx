'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Button, Input, cn } from '@askalert/ui';
import { ChatBubble, ChatDayPill } from '../app/chat-bubble';
import { buildChatTimeline } from '../../lib/app/chat-timeline';
import {
  isUuid,
  listConversationsForMe,
  reportConversationAbuse,
  type HubConversationListItem,
} from '../../lib/app/conversation-remote';
import { useConversationHub } from '../../lib/app/use-conversation-hub';
import { useChatLive } from '../../lib/app/use-chat-live';
import { usePlanStore } from '../../lib/app/plan-store';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { askSummaryPreview } from '../../lib/format-ask-summary';

export function VendorChatView({ conversationId }: { conversationId: string }) {
  const liveRevision = useChatLive(isUuid(conversationId) ? conversationId : undefined);
  const hub = useConversationHub({
    conversationId: isUuid(conversationId) ? conversationId : null,
    revision: liveRevision,
  });
  const { check } = usePlanStore();
  const [meta, setMeta] = useState<HubConversationListItem | null>(null);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [maskNotice, setMaskNotice] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [busy, setBusy] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!webSupabaseEnabled() || !isUuid(conversationId)) {
      return;
    }
    let cancelled = false;
    void listConversationsForMe().then((result) => {
      if (cancelled || !('conversations' in result)) {
        return;
      }
      setMeta(result.conversations.find((row) => row.id === conversationId) ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [conversationId, liveRevision]);

  const timeline = useMemo(() => {
    const messages = hub.hubMessages.map((message) => ({
      id: message.id,
      from:
        message.sender_role === 'buyer'
          ? ('buyer' as const)
          : message.sender_role === 'vendor'
            ? ('vendor' as const)
            : message.sender_role === 'agent' || message.sender_role === 'bot'
              ? ('agent' as const)
              : ('system' as const),
      text: message.body ?? '',
      at: message.created_at
        ? new Date(message.created_at).toLocaleTimeString('en-NG', {
            hour: '2-digit',
            minute: '2-digit',
          })
        : '',
      createdAtIso: message.created_at ?? undefined,
      filtered: message.filtered,
      deliveredAt: message.created_at
        ? new Date(message.created_at).toLocaleTimeString('en-NG', {
            hour: '2-digit',
            minute: '2-digit',
          })
        : undefined,
      readAt:
        message.sender_role === 'vendor' && meta && meta.unread === 0
          ? new Date(message.created_at).toLocaleTimeString('en-NG', {
              hour: '2-digit',
              minute: '2-digit',
            })
          : undefined,
    }));
    return buildChatTimeline(messages);
  }, [hub.hubMessages, meta]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [timeline.length]);

  const allowancePreview = check('relay_message');
  const remainingHint =
    allowancePreview.outcome === 'warn_at_80'
      ? `${allowancePreview.reason} ${allowancePreview.nextStep}`
      : allowancePreview.outcome === 'block'
        ? `${allowancePreview.reason} ${allowancePreview.nextStep}`
        : allowancePreview.remaining != null
          ? `Chat messages left this period: ${allowancePreview.remaining}`
          : null;

  const send = () => {
    const trimmed = draft.trim();
    if (!trimmed || busy) {
      return;
    }
    setBusy(true);
    void hub.sendHubMessage(trimmed).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setNotice(
          result.error ?? 'Could not send. Check your chat allowance and try again.',
        );
        return;
      }
      setMaskNotice(Boolean(result.filtered));
      setDraft('');
      setNotice(null);
    });
  };

  const onReport = () => {
    const reason = reportReason.trim();
    if (!reason) {
      return;
    }
    setBusy(true);
    void reportConversationAbuse(conversationId, reason).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setNotice(result.error ?? 'Could not send the report.');
        return;
      }
      setReportOpen(false);
      setReportReason('');
      setNotice('Thanks — our team will review this chat.');
    });
  };

  if (!isUuid(conversationId)) {
    return (
      <div className="space-y-4">
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
        <h1 className="text-3xl font-extrabold tracking-tight">Chat not found</h1>
        <Button href="/vendor/chat/" className="min-h-11">
          All chats
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-6rem)] flex-col overflow-hidden lg:h-[calc(100vh-8rem)]">
      <header className="border-b border-border/70 pb-3">
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
        <div className="mt-2 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-extrabold tracking-tight text-foreground">
              {meta?.title ?? 'Buyer chat'}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {meta?.categorySlug
                ? meta.categorySlug.replace(/-/g, ' ')
                : 'Private until booking'}
              {meta?.leadRef ? ` · ${meta.leadRef}` : ''}
            </p>
          </div>
          <Link
            href="/vendor/chat/"
            className="min-h-11 shrink-0 rounded-xl px-3 py-2 text-sm font-bold text-orange-text"
          >
            Inbox
          </Link>
        </div>
      </header>

      {(meta?.requestId || meta?.bookingId) && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {meta.requestId ? (
            <div className="rounded-2xl border border-border/60 bg-card px-3 py-2">
              <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                Request
              </p>
              <p className="mt-0.5 text-sm font-semibold text-foreground">
                {meta.requestRef ?? askSummaryPreview(meta.requestId, 12)}
              </p>
            </div>
          ) : null}
          {meta.bookingId ? (
            <div className="rounded-2xl border border-border/60 bg-card px-3 py-2">
              <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                Booking
              </p>
              <p className="mt-0.5 text-sm font-semibold text-foreground">
                {askSummaryPreview(meta.bookingId, 12)}
              </p>
            </div>
          ) : null}
        </div>
      )}

      <div className="aa-scroll mt-3 flex-1 space-y-3 overflow-y-auto px-0.5 pb-3">
        {timeline.map((item) =>
          item.kind === 'day' ? (
            <ChatDayPill key={item.key} label={item.label} />
          ) : (
            <ChatBubble
              key={item.key}
              message={item.message}
              group={item.group}
              showSender={item.showSender}
              peerName={meta?.title ?? 'Buyer'}
              selfFrom="vendor"
            />
          ),
        )}
        <div ref={bottomRef} />
      </div>

      {maskNotice ? (
        <p className="mb-2 text-xs font-semibold text-orange-text" role="status">
          We hid contact details in that message. Keep numbers off this chat.
        </p>
      ) : null}
      {notice ? (
        <p className="mb-2 text-xs font-semibold text-foreground" role="status">
          {notice}
        </p>
      ) : null}
      {remainingHint ? (
        <p className="mb-2 text-xs text-muted-foreground">{remainingHint}</p>
      ) : null}

      <div className="border-t border-border/70 pt-3">
        <div className="flex items-end gap-2">
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                send();
              }
            }}
            placeholder="Write a reply…"
            className="min-h-11 flex-1"
            disabled={busy || !hub.ready}
          />
          <Button className="min-h-11 min-w-11" disabled={busy || !hub.ready} onClick={send}>
            Send
          </Button>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            className={cn(
              'min-h-11 rounded-xl px-3 text-xs font-bold text-muted-foreground',
              reportOpen && 'text-orange-text',
            )}
            onClick={() => setReportOpen((open) => !open)}
          >
            Report abuse
          </button>
          {meta?.leadId ? (
            <Link
              href={`/vendor/leads/?id=${encodeURIComponent(meta.leadId)}`}
              className="inline-flex min-h-11 items-center rounded-xl px-3 text-xs font-bold text-orange-text"
            >
              Open lead
            </Link>
          ) : null}
        </div>
        {reportOpen ? (
          <div className="mt-2 space-y-2 rounded-2xl border border-border/60 bg-card p-3">
            <Input
              value={reportReason}
              onChange={(event) => setReportReason(event.target.value)}
              placeholder="What went wrong?"
              className="min-h-11"
            />
            <Button className="min-h-11" disabled={busy || !reportReason.trim()} onClick={onReport}>
              Submit report
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
