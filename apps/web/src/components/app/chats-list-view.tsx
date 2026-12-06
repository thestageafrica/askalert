'use client';

import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { EmptyState } from './empty-state';
import { askSummaryPreview } from '../../lib/format-ask-summary';
import { useMockStore } from '../../lib/app/mock-store';
import { chatHref } from '../../lib/app/static-nav';
import {
  listConversationsForMe,
  type HubConversationListItem,
} from '../../lib/app/conversation-remote';
import { useAuth } from '../../lib/auth/auth-provider';
import { webSupabaseEnabled } from '../../lib/supabase-browser';

function formatWhen(value: string | null): string {
  if (!value) {
    return '';
  }
  try {
    return new Intl.DateTimeFormat('en-NG', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(value));
  } catch {
    return '';
  }
}

export function ChatsListView() {
  const { chats } = useMockStore();
  const { user, ready: authReady } = useAuth();
  const [hubChats, setHubChats] = useState<HubConversationListItem[] | null>(null);
  const [hubError, setHubError] = useState<string | null>(null);
  const supabaseOn = webSupabaseEnabled();

  useEffect(() => {
    if (!supabaseOn || !authReady) {
      return;
    }
    if (!user) {
      setHubChats([]);
      setHubError(null);
      return;
    }
    let cancelled = false;
    void listConversationsForMe().then((result) => {
      if (cancelled) {
        return;
      }
      if ('conversations' in result) {
        setHubChats(result.conversations);
        setHubError(null);
      } else {
        setHubChats(null);
        setHubError(result.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [supabaseOn, authReady, user]);

  const usingHub = supabaseOn && hubChats !== null;
  const list = usingHub
    ? hubChats.map((row) => ({
        id: row.id,
        vendorAlias:
          row.kind === 'buyer_concierge' && row.title
            ? row.title
            : row.title || 'Conversation',
        missionTag:
          row.kind === 'buyer_concierge'
            ? row.requestRef
              ? `AskAlert · ${row.requestRef}`
              : 'AskAlert assistant'
            : row.categorySlug
              ? row.categorySlug.replace(/-/g, ' ')
              : 'Vendor chat',
        lastText: askSummaryPreview(row.lastBody ?? 'No messages yet', 100),
        lastAt: formatWhen(row.lastAt),
        unreadCount: row.unread,
        typing: false,
      }))
    : chats.map((chat) => {
        const last = chat.messages[chat.messages.length - 1];
        return {
          id: chat.id,
          vendorAlias: chat.vendorAlias,
          missionTag: chat.missionTag,
          lastText: chat.typing ? `${chat.vendorAlias} is typing…` : (last?.text ?? ''),
          lastAt: last?.at ?? '',
          unreadCount: chat.unreadCount,
          typing: chat.typing,
        };
      });

  return (
    <div>
      <div className="border-b border-border/70 px-4 py-4 lg:hidden">
        <h1 className="text-xl font-extrabold tracking-tight text-foreground">Messages</h1>
        <p className="mt-1 text-xs text-muted-foreground">Private until you book</p>
      </div>
      <div className="hidden px-0 pb-4 pt-2 lg:block">
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Messages</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {usingHub
            ? 'WhatsApp and in-app chat share one timeline when your number is linked.'
            : 'Private until you book.'}
        </p>
      </div>
      <div className="space-y-3 px-4 pt-2 lg:mx-auto lg:max-w-2xl lg:px-0 lg:pt-0">
        {hubError ? (
          <EmptyState
            title="Could not load chats"
            description="Please refresh and try again. If this keeps happening, open support from the menu."
            action={
              <Button
                onClick={() => {
                  setHubError(null);
                  setHubChats(null);
                  void listConversationsForMe().then((result) => {
                    if ('conversations' in result) {
                      setHubChats(result.conversations);
                      setHubError(null);
                    } else {
                      setHubError(result.error);
                    }
                  });
                }}
              >
                Try again
              </Button>
            }
          />
        ) : list.length === 0 ? (
          <EmptyState
            title="No chats yet"
            description={
              usingHub
                ? 'Chats appear here after you start an ask in the app or on WhatsApp with a linked number.'
                : 'Chats open when AskAlert starts asking vendors.'
            }
            action={<Button href="/app">Start an ask</Button>}
          />
        ) : (
          list.map((chat) => {
            const initials = chat.vendorAlias
              .split(' ')
              .map((part) => part[0])
              .join('')
              .slice(0, 2)
              .toUpperCase();

            return (
              <a
                key={chat.id}
                href={chatHref(chat.id)}
                className="flex gap-3 rounded-[1.4rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)] transition hover:-translate-y-0.5"
              >
                <div className="relative flex size-11 shrink-0 items-center justify-center rounded-2xl bg-navy-950 text-xs font-extrabold text-orange-400">
                  {initials}
                  {chat.unreadCount > 0 ? (
                    <span className="absolute -right-1 -top-1 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-orange-500 px-1 text-[10px] font-bold text-navy-900">
                      {chat.unreadCount > 9 ? '9+' : chat.unreadCount}
                    </span>
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3">
                    <p className="truncate font-extrabold text-foreground">{chat.vendorAlias}</p>
                    <p className="shrink-0 text-xs text-muted-foreground">{chat.lastAt}</p>
                  </div>
                  <p className="mt-0.5 text-xs font-semibold text-orange-text">{chat.missionTag}</p>
                  <p className="mt-1.5 line-clamp-2 text-sm text-muted-foreground">{chat.lastText}</p>
                </div>
              </a>
            );
          })
        )}
      </div>
    </div>
  );
}
