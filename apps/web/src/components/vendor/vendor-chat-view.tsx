'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { useVendorPlanAllowances } from '../../lib/vendor/use-vendor-plan-allowances';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { askSummaryPreview } from '../../lib/format-ask-summary';

function shortLeadChip(row: HubConversationListItem | null): string | null {
  if (!row) return null;
  const raw = (row.leadRef || row.leadId || '').replace(/^LEAD:/i, '').trim();
  if (!raw) return null;
  if (raw.length <= 8) return raw.toUpperCase();
  // Prefer readable prefix when UUID-like
  return raw.slice(0, 8).toUpperCase();
}

function peerLabel(row: HubConversationListItem | null): string {
  const raw = row?.title?.trim() || 'Buyer';
  // Hub titles often look like "Buyer · Ada" — show the alias.
  return raw.replace(/^buyer\s*[·•\-–:]\s*/i, '').trim() || raw;
}

function initialsFrom(label: string): string {
  const cleaned = label.replace(/^buyer\s*[·•\-–:]\s*/i, '').trim() || label;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  const first = parts[0] ?? '';
  const second = parts[1] ?? '';
  if (first && second) {
    return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function VendorChatView({ conversationId }: { conversationId: string }) {
  const router = useRouter();
  const liveRevision = useChatLive(isUuid(conversationId) ? conversationId : undefined);
  const hub = useConversationHub({
    conversationId: isUuid(conversationId) ? conversationId : null,
    revision: liveRevision,
  });
  const { refresh: refreshPlan } = usePlanStore();
  const { profileId } = useVendorStore();
  const { chatLimit, chatLabel } = useVendorPlanAllowances();
  const [inbox, setInbox] = useState<HubConversationListItem[]>([]);
  const [meta, setMeta] = useState<HubConversationListItem | null>(null);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [maskNotice, setMaskNotice] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [busy, setBusy] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!webSupabaseEnabled() || !isUuid(conversationId)) {
      return;
    }
    let cancelled = false;
    void listConversationsForMe().then((result) => {
      if (cancelled || !('conversations' in result)) {
        return;
      }
      // When profileId is not yet loaded, show nothing rather than all buyer_vendor rows.
      // This prevents cross-contamination for dual-role users.
      const vendorChats = profileId
        ? result.conversations.filter(
            (row) => row.kind === 'buyer_vendor' && row.vendorProfileId === profileId,
          )
        : [];
      setInbox(vendorChats);
      setMeta(vendorChats.find((row) => row.id === conversationId) ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [conversationId, liveRevision, profileId]);

  // Optimistically clear the unread dot for the conversation the vendor has open.
  useEffect(() => {
    if (hub.ready) {
      setInbox((prev) =>
        prev.map((row) => (row.id === conversationId ? { ...row, unread: 0 } : row)),
      );
    }
  }, [hub.ready, conversationId]);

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

  // Use the shared hook so the footer counter matches the header pill and menu card.
  const remainingHint = chatLimit > 0 ? `Chat messages: ${chatLabel}` : null;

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
      inputRef.current?.focus();
      // Refresh plan state so the counter updates immediately without a page reload.
      void refreshPlan();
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
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-navy-950 text-xs font-extrabold text-orange-400">
                    {initialsFrom(label)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-bold text-foreground">{label}</p>
                      {row.unread > 0 ? (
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
          <Link
            href="/vendor/chat/"
            className="flex size-11 shrink-0 items-center justify-center rounded-full text-lg text-muted-foreground hover:bg-card-muted lg:hidden"
            aria-label="Back to inbox"
          >
            ←
          </Link>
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

        <div className="aa-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-4 lg:px-5">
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
                selfFrom="vendor"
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
          <div className="flex items-end gap-2">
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
              className="min-h-[2.75rem] flex-1 resize-none overflow-y-auto rounded-2xl border border-border/70 bg-surface-subtle/90 px-3.5 py-2.5 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground/80 focus:border-orange-500/50 focus:outline-none focus:ring-2 focus:ring-orange-500/30 disabled:opacity-50"
              style={{ maxHeight: '8rem' }}
              disabled={busy || !hub.ready}
              aria-label="Message"
            />
            <button
              type="button"
              disabled={busy || !hub.ready || !draft.trim()}
              onClick={send}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full bg-orange-500 text-navy-900 shadow-[0_4px_14px_color-mix(in_srgb,var(--orange-500)_40%,transparent)] transition hover:bg-orange-400 disabled:opacity-40"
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
              onClick={() => setReportOpen((open) => !open)}
            >
              Report abuse
            </button>
            {leadHref ? (
              <Link
                href={leadHref}
                className="inline-flex min-h-11 items-center rounded-xl px-3 text-xs font-bold text-orange-text"
              >
                Open lead
              </Link>
            ) : null}
          </div>
          {reportOpen ? (
            <div className="mt-2 space-y-2 rounded-2xl border border-border/60 bg-surface-subtle p-3">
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
    </div>
  );
}
