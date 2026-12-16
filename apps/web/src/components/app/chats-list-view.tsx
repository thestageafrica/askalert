'use client';

import { useMemo, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { Avatar } from './avatar';
import { EmptyState } from './empty-state';
import { askSummaryPreview } from '../../lib/format-ask-summary';
import { useMockStore } from '../../lib/app/mock-store';
import { chatHref } from '../../lib/app/static-nav';
import { useConversations } from '../../lib/app/use-conversations';
import { webSupabaseEnabled } from '../../lib/supabase-browser';

/** Today shows the time, yesterday says so, anything older shows the date. */
function formatWhen(value: string | null): string {
  if (!value) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startThat = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const days = Math.round((startToday.getTime() - startThat.getTime()) / 86_400_000);
  if (days === 0) {
    return new Intl.DateTimeFormat('en-NG', { hour: '2-digit', minute: '2-digit' }).format(date);
  }
  if (days === 1) {
    return 'Yesterday';
  }
  return new Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'short' }).format(date);
}

type Filter = 'all' | 'unread' | 'assistant' | 'vendors';

const FILTERS: ReadonlyArray<{ value: Filter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'assistant', label: 'AskAlert' },
  { value: 'vendors', label: 'Vendors' },
];

type Row = {
  id: string;
  name: string;
  photoUrl: string | null;
  tag: string;
  assistant: boolean;
  lastText: string;
  lastAt: string;
  unreadCount: number;
  typing: boolean;
};

export function ChatsListView() {
  const { chats } = useMockStore();
  const supabaseOn = webSupabaseEnabled();
  const { conversations: hubConversations, loading } = useConversations('buyer');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');

  const usingHub = supabaseOn && !loading;
  const rows = useMemo<Row[]>(() => {
    if (usingHub) {
      return hubConversations.map((row) => {
        const assistant = row.kind === 'buyer_concierge';
        return {
          id: row.id,
          name: row.counterpartName || row.requestRef || 'Conversation',
          photoUrl: row.counterpartAvatarUrl,
          tag: assistant
            ? row.requestRef
              ? `Request ${row.requestRef}`
              : 'AskAlert assistant'
            : row.categorySlug
              ? row.categorySlug.replace(/-/g, ' ')
              : 'Vendor chat',
          assistant,
          lastText: askSummaryPreview(row.lastBody ?? 'No messages yet', 100),
          lastAt: formatWhen(row.lastAt),
          unreadCount: row.unreadCount,
          typing: false,
        };
      });
    }
    return chats.map((chat) => {
      const last = chat.messages[chat.messages.length - 1];
      return {
        id: chat.id,
        name: chat.vendorAlias,
        photoUrl: null,
        tag: chat.missionTag,
        assistant: chat.missionTag.startsWith('AskAlert'),
        lastText: chat.typing ? `${chat.vendorAlias} is typing…` : (last?.text ?? ''),
        lastAt: last?.at ?? '',
        unreadCount: chat.unreadCount,
        typing: Boolean(chat.typing),
      };
    });
  }, [usingHub, hubConversations, chats]);

  const unreadTotal = rows.reduce((n, r) => n + r.unreadCount, 0);
  const q = query.trim().toLowerCase();
  const shown = rows
    .filter((r) => (filter === 'unread' ? r.unreadCount > 0 : filter === 'assistant' ? r.assistant : filter === 'vendors' ? !r.assistant : true))
    .filter((r) => !q || [r.name, r.tag, r.lastText].some((f) => f.toLowerCase().includes(q)));

  return (
    <div className="lg:mx-auto lg:max-w-2xl">
      <div className="px-4 pb-2 pt-4 lg:px-0 lg:pt-2">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-foreground lg:text-3xl">Messages</h1>
            <p className="mt-1 text-xs text-muted-foreground lg:text-sm">
              {usingHub ? 'WhatsApp and in-app chat share one timeline when your number is linked.' : 'Private until you book.'}
            </p>
          </div>
          {unreadTotal > 0 ? (
            <span className="shrink-0 rounded-full bg-orange-500 px-3 py-1 text-xs font-extrabold text-navy-900">{unreadTotal} new</span>
          ) : null}
        </div>
      </div>

      {rows.length > 0 ? (
        <div className="space-y-3 px-4 pb-3 pt-2 lg:px-0">
          <label htmlFor="chat-search" className="sr-only">
            Search messages
          </label>
          <div className="relative">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">
              <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="2" />
              <path d="m16 16 4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <input
              id="chat-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats"
              className="min-h-11 w-full rounded-full border border-border/70 bg-card pl-10 pr-4 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            />
          </div>
          <div role="tablist" aria-label="Filter chats" className="-mx-1 flex gap-1.5 overflow-x-auto px-1">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                role="tab"
                aria-selected={filter === f.value}
                onClick={() => setFilter(f.value)}
                className={cn(
                  'min-h-11 shrink-0 rounded-full border px-4 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
                  filter === f.value ? 'border-orange-400/40 bg-orange-500 text-navy-900' : 'border-border/70 bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="px-4 pb-6 lg:px-0">
        {rows.length === 0 ? (
          <EmptyState
            title="No chats yet"
            description={
              usingHub
                ? 'Chats appear here after you start an ask in the app or on WhatsApp with a linked number.'
                : 'Chats open when AskAlert starts asking vendors.'
            }
            action={<Button href="/app">Start an ask</Button>}
          />
        ) : shown.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
            {q ? 'No chats match your search.' : 'Nothing here.'}
          </p>
        ) : (
          <ul className="divide-y divide-border/60 overflow-hidden rounded-[1.5rem] border border-border/60 bg-card shadow-sm">
            {shown.map((chat) => (
              <li key={chat.id}>
                <a
                  href={chatHref(chat.id)}
                  className="flex min-h-[4.5rem] items-center gap-3 px-4 py-3.5 transition hover:bg-card-muted/60 focus-visible:bg-card-muted/60 focus-visible:outline-none"
                >
                  <Avatar name={chat.name} kind={chat.assistant ? 'assistant' : 'user'} photoUrl={chat.photoUrl} size="lg" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className={cn('truncate text-[15px] text-foreground', chat.unreadCount > 0 ? 'font-extrabold' : 'font-bold')}>{chat.name}</p>
                      <p className={cn('shrink-0 text-xs tabular-nums', chat.unreadCount > 0 ? 'font-bold text-orange-text' : 'text-muted-foreground')}>{chat.lastAt}</p>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] font-bold uppercase tracking-wide text-orange-text">{chat.tag}</p>
                    <div className="mt-0.5 flex items-center justify-between gap-3">
                      <p className={cn('line-clamp-1 text-sm', chat.typing ? 'font-semibold text-orange-text' : chat.unreadCount > 0 ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
                        {chat.lastText}
                      </p>
                      {chat.unreadCount > 0 ? (
                        <span className="inline-flex min-h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-orange-500 px-1.5 text-[11px] font-extrabold text-navy-900">
                          {chat.unreadCount > 99 ? '99+' : chat.unreadCount}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
