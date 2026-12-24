'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, cn } from '@askalert/ui';
import { Avatar } from '../app/avatar';
import { ChatBubble, ChatDayPill } from '../app/chat-bubble';
import { ChatBackButton } from '../app/chat-back-button';
import { ChatReportSheet } from '../app/chat-report-sheet';
import { MistakeReportSheet } from '../app/mistake-report-sheet';
import { MISTAKE_THANKS } from '../../lib/app/mistake-report';
import { PendingPhotoStrip, PhotoPickButton, useChatPhotoDraft } from '../app/chat-photos';
import { buildChatTimeline } from '../../lib/app/chat-timeline';
import {
  hubMarkRead,
  isUuid,
} from '../../lib/app/conversation-remote';
import { useConversations } from '../../lib/app/use-conversations';
import { useConversationHub } from '../../lib/app/use-conversation-hub';
import { useChatLive } from '../../lib/app/use-chat-live';
import { usePlanStore } from '../../lib/app/plan-store';
import { useVendorPlanAllowances } from '../../lib/vendor/use-vendor-plan-allowances';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { askSummaryPreview } from '../../lib/format-ask-summary';
import type { HubConversationItem } from '../../lib/app/use-conversations';

function shortLeadChip(row: HubConversationItem | null): string | null {
  if (!row) return null;
  const raw = (row.leadRef || row.leadId || '').replace(/^LEAD:/i, '').trim();
  if (!raw) return null;
  if (raw.length <= 8) return raw.toUpperCase();
  return raw.slice(0, 8).toUpperCase();
}

function peerLabel(row: HubConversationItem | null): string {
  // counterpartName is already the clean buyer alias from the server.
  return row?.counterpartName?.trim() || 'Buyer';
}


export function VendorChatView({ conversationId }: { conversationId: string }) {
  const router = useRouter();
  const liveRevision = useChatLive(isUuid(conversationId) ? conversationId : undefined);
  const hub = useConversationHub({
    conversationId: isUuid(conversationId) ? conversationId : null,
    revision: liveRevision,
  });
  const { refresh: refreshPlan } = usePlanStore();
  const { chatLimit, chatLabel } = useVendorPlanAllowances();
  const { conversations: inbox, refresh: refreshInbox } = useConversations('vendor');
  const meta = inbox.find((row) => row.id === conversationId) ?? null;
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [maskNotice, setMaskNotice] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [mistake, setMistake] = useState<{ messageId: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const photoDraft = useChatPhotoDraft(isUuid(conversationId) ? conversationId : null, () => {
    void hub.refreshMessages();
    void refreshPlan();
  });

  // Refresh inbox when live revision changes (new messages arrived).
  useEffect(() => {
    if (webSupabaseEnabled() && isUuid(conversationId)) {
      refreshInbox();
    }
  }, [conversationId, liveRevision, refreshInbox]);

  // Mark read in vendor mode whenever the hub loads or new messages arrive.
  useEffect(() => {
    if (hub.ready && hub.conversationId) {
      void hubMarkRead(hub.conversationId, 'vendor');
      refreshInbox();
    }
  }, [hub.ready, hub.conversationId, hub.hubMessages.length, refreshInbox]);

  const timeline = useMemo(() => {
    const messages = hub.hubMessages.map((message) => ({
      id: message.id,
      from:
        message.sender_role === 'buyer'
          ? ('buyer' as const)
          : message.sender_role === 'vendor'
            ? ('vendor' as const)
            : message.sender_role === 'admin'
              ? ('staff' as const)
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
      photos: message.photos,
      notice: message.notice,
      deliveredAt: message.created_at
        ? new Date(message.created_at).toLocaleTimeString('en-NG', {
            hour: '2-digit',
            minute: '2-digit',
          })
        : undefined,
      readAt:
        message.sender_role === 'vendor' && meta && meta.unreadCount === 0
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

  // Use the shared hook so the footer counter matches the header pill and menu card.
  const remainingHint = chatLimit > 0 ? `Chat messages: ${chatLabel}` : null;

  const send = () => {
    const trimmed = draft.trim();
    if (busy || photoDraft.sending) {
      return;
    }
    if (photoDraft.pending.length > 0) {
      void photoDraft.send(trimmed).then((sent) => {
        if (sent) {
          setDraft('');
          setNotice(null);
        }
      });
      return;
    }
    if (!trimmed) {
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
      inputRef.current?.focus();
      // Refresh plan state so the counter updates immediately without a page reload.
      void refreshPlan();
    });
  };

  if (!isUuid(conversationId)) {
    return (
      <div className="space-y-4 p-4">
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
        <h1 className="text-3xl font-extrabold tracking-tight">Chat not found</h1>
        <Button href="/vendor/chat/" className="min-h-11">
          All chats
        </Button>
      </div>
    );
  }

  const alias = peerLabel(meta);
  const leadChip = shortLeadChip(meta);
  const leadHref = meta?.leadId
    ? `/vendor/leads/?id=${encodeURIComponent(meta.leadId)}`
    : null;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-surface-subtle lg:grid lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)] lg:gap-4 lg:overflow-hidden lg:bg-transparent lg:p-4">
      {/* Desktop inbox rail */}
      <aside className="hidden overflow-hidden rounded-[1.5rem] border border-border/60 bg-card lg:flex lg:flex-col">
        <div className="border-b border-border/70 px-4 py-3">
          <p className="text-sm font-extrabold text-foreground">Inbox</p>
          <p className="text-xs text-muted-foreground">Buyers who messaged you</p>
        </div>
        <div className="aa-scroll flex-1 space-y-1.5 overflow-y-auto p-3">
          {inbox.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">No chats yet.</p>
          ) : (
            inbox.map((row) => {
              const active = row.id === conversationId;
              const label = peerLabel(row);
              const chip = shortLeadChip(row);
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() =>
                    router.push(`/vendor/chat/open/?id=${encodeURIComponent(row.id)}`)
                  }
                  className={cn(
                    'flex w-full min-h-14 items-center gap-3 rounded-2xl border px-3 py-2 text-left transition',
                    active
                      ? 'border-orange-500/35 bg-gradient-to-r from-orange-500/12 to-transparent shadow-sm'
                      : 'border-transparent hover:border-border/70 hover:bg-card-muted',
                  )}
                >
                  <Avatar name={label} photoUrl={row.counterpartAvatarUrl} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-bold text-foreground">{label}</p>
                      {row.unreadCount > 0 ? (
                        <span className="size-2 shrink-0 rounded-full bg-orange-500" aria-hidden />
                      ) : null}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {chip ? `Lead ${chip}` : row.categorySlug?.replace(/-/g, ' ') || 'Chat'}
                    </p>
                    {row.lastBody ? (
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground/80">
                        {askSummaryPreview(row.lastBody, 48)}
                      </p>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Thread column — full-screen on mobile */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:rounded-[1.5rem] lg:border lg:border-border/60 lg:bg-card">
        <div className="flex w-full items-center gap-2 border-b border-border/70 bg-card px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] lg:rounded-t-[1.5rem] lg:pt-3">
          <ChatBackButton href="/vendor/chat/" label="Back to inbox" className="lg:hidden" />
          <Avatar name={alias} photoUrl={meta?.counterpartAvatarUrl} size="md" className="shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Desktop breadcrumb: Chat > Buyer alias */}
            <nav aria-label="Breadcrumb" className="mb-0.5 hidden lg:flex">
              <ol className="flex items-center gap-1 text-xs text-muted-foreground">
                <li>
                  <Link href="/vendor/chat/" className="font-semibold hover:text-foreground">
                    Chat
                  </Link>
                </li>
                <li aria-hidden>›</li>
                <li className="truncate font-semibold text-foreground" aria-current="page">
                  {alias}
                </li>
              </ol>
            </nav>
            <span className="truncate text-sm font-extrabold text-foreground">{alias}</span>
            <span className="truncate text-xs text-muted-foreground">
              {leadChip ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="rounded-md bg-card-muted px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-orange-text">
                    {leadChip}
                  </span>
                  <span>Private until booking</span>
                </span>
              ) : (
                'Private until booking'
              )}
            </span>
          </div>
          {leadHref ? (
            <Button href={leadHref} variant="secondary" className="min-h-9 shrink-0 text-xs">
              Lead
            </Button>
          ) : null}
        </div>

        <div className="aa-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-4 lg:px-5">
          {timeline.map((item) =>
            item.kind === 'day' ? (
              <ChatDayPill key={item.key} label={item.label} />
            ) : (
              <ChatBubble
                key={item.key}
                message={item.message}
                group={item.group}
                showSender={item.showSender}
                peerName={alias}
                peerPhotoUrl={meta?.counterpartAvatarUrl}
                selfFrom="vendor"
                onReportMistake={meta?.kind === 'buyer_vendor' && isUuid(item.message.id) ? (messageId) => setMistake({ messageId }) : undefined}
              />
            ),
          )}
          <div ref={bottomRef} />
        </div>

        {maskNotice ? (
          <p className="shrink-0 border-t border-orange-500/20 bg-orange-500/5 px-4 py-2 text-xs font-semibold text-orange-text" role="status">
            We hid contact details in that message. Keep numbers off this chat.
          </p>
        ) : null}
        {notice ? (
          <p className="shrink-0 border-t border-border/60 px-4 py-2 text-xs font-semibold text-foreground" role="status">
            {notice}
          </p>
        ) : null}

        <div className="border-t border-border/70 bg-card px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 lg:rounded-b-[1.5rem]">
          {remainingHint ? (
            <p className="mb-2 text-[11px] text-muted-foreground" aria-live="polite">{remainingHint}</p>
          ) : null}
          <div className="mb-2 flex gap-2 overflow-x-auto pb-0.5">
            {(['Send quote', 'Ask for photos', 'Share availability'] as const).map((reply) => (
              <button
                key={reply}
                type="button"
                className="min-h-9 shrink-0 rounded-full border border-border/70 bg-surface-subtle px-3.5 text-xs font-semibold text-foreground transition hover:border-orange-500/50 hover:bg-orange-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                onClick={() => setDraft(reply)}
              >
                {reply}
              </button>
            ))}
          </div>
          <PendingPhotoStrip items={photoDraft.pending} onRemove={photoDraft.remove} sending={photoDraft.sending} />
          {photoDraft.error ? <p className="mb-2 text-xs font-medium text-warning" role="alert">{photoDraft.error}</p> : null}
          <div className="flex items-end gap-1.5 rounded-[1.75rem] border border-border/70 bg-surface-subtle/80 p-1.5 shadow-sm transition focus-within:border-orange-500/50 focus-within:ring-2 focus-within:ring-orange-500/25">
            <PhotoPickButton onPick={photoDraft.add} disabled={photoDraft.sending || photoDraft.full || busy || !hub.ready} />
            <textarea
              ref={inputRef}
              rows={1}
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
                  send();
                }
              }}
              placeholder="Write a reply…"
              className="min-h-11 flex-1 resize-none overflow-y-auto bg-transparent px-3 py-2.5 text-[15px] leading-relaxed text-foreground placeholder:text-muted-foreground/80 focus:outline-none disabled:opacity-50"
              style={{ maxHeight: '8rem' }}
              disabled={busy || !hub.ready}
              aria-label="Message"
            />
            <button
              type="button"
              disabled={busy || photoDraft.sending || !hub.ready || (!draft.trim() && photoDraft.pending.length === 0)}
              onClick={send}
              className="flex size-11 shrink-0 items-center justify-center rounded-full bg-orange-500 text-navy-900 shadow-[0_4px_14px_color-mix(in_srgb,var(--orange-500)_40%,transparent)] transition hover:bg-orange-400 active:scale-95 disabled:bg-border disabled:text-muted-foreground disabled:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              aria-label="Send message"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className={cn(
                'min-h-11 rounded-xl px-3 text-xs font-bold text-muted-foreground',
                reportOpen && 'text-orange-text',
              )}
              onClick={() => setReportOpen(true)}
            >
              Report abuse
            </button>
            {meta?.kind === 'buyer_vendor' ? (
              <button type="button" className="min-h-11 rounded-xl px-3 text-xs font-bold text-muted-foreground" onClick={() => setMistake({ messageId: null })}>
                Report a mistake
              </button>
            ) : null}
            {leadHref ? (
              <Link
                href={leadHref}
                className="inline-flex min-h-11 items-center rounded-xl px-3 text-xs font-bold text-orange-text"
              >
                Open lead
              </Link>
            ) : null}
          </div>
          <MistakeReportSheet
            conversationId={conversationId}
            target={mistake}
            onClose={() => setMistake(null)}
            onSent={() => {
              setMistake(null);
              setNotice(MISTAKE_THANKS);
            }}
          />
          <ChatReportSheet
            conversationId={conversationId}
            open={reportOpen}
            onClose={() => setReportOpen(false)}
            onSent={() => {
              setReportOpen(false);
              setNotice('Thanks. Our team will review this chat.');
            }}
          />
        </div>
      </div>
    </div>
  );
}
