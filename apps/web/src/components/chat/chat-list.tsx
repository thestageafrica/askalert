'use client';

import { useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { CHAT_TABS, chatPreview, emptyLine, visibleChats, type ChatRow, type ChatTab } from '../../lib/chat/chat-list';
import { formatWhen } from '../../lib/chat/when';
import { Avatar } from '../app/avatar';
import { EmptyState } from '../app/empty-state';
import { MediaIcon, StateChip } from './chat-chips';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

export type ChatListProps = {
  rows: ChatRow[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  hrefFor: (id: string) => string;
  /** Pin and archive. Left out where nothing can be saved. */
  onMark?: (id: string, mark: { pinned?: boolean; archived?: boolean }) => void;
  activeId?: string;
  empty: { title: string; line: string; action: { href: string; label: string } };
};

/** The chat list for buyers and vendors. The search text lives in this component only. */
export function ChatList({ rows, loading, failed, onRetry, hrefFor, onMark, activeId, empty }: ChatListProps) {
  const [tab, setTab] = useState<ChatTab>('all');
  const [query, setQuery] = useState('');
  const [archived, setArchived] = useState(false);
  const shown = visibleChats(rows, { tab, query, archived });
  const archivedCount = rows.filter((r) => r.archived).length;

  if (failed && rows.length === 0) {
    return (
      <div role="alert" className="rounded-[1.5rem] border border-border bg-card p-5">
        <p className="text-sm font-bold">Your chats did not load.</p>
        <p className="mt-1 text-sm text-muted-foreground">Check your connection, then try again.</p>
        <Button type="button" variant="secondary" className="mt-4" onClick={onRetry}>Try again</Button>
      </div>
    );
  }
  if (loading && rows.length === 0) return <ChatListSkeleton />;
  if (rows.length === 0) return <EmptyState title={empty.title} description={empty.line} action={<Button href={empty.action.href}>{empty.action.label}</Button>} />;

  return (
    <div className="space-y-3">
      {failed ? (
        <p role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-1 text-xs font-semibold">
          This list may be out of date.
          <button type="button" onClick={onRetry} className={cn('min-h-11 px-2 font-bold text-orange-text underline', FOCUS)}>Try again</button>
        </p>
      ) : null}
      <div className="relative">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">
          <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="2" />
          <path d="m16 16 4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" aria-label="Search chats by name or request" placeholder="Search by name or request"
          className={cn('min-h-11 w-full rounded-full border border-border bg-card pl-10 pr-4 text-sm placeholder:text-muted-foreground', FOCUS)} />
      </div>
      <div role="group" aria-label="Show" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
        {CHAT_TABS.map((t) => (
          <button key={t.value} type="button" aria-pressed={tab === t.value} onClick={() => setTab(t.value)}
            className={cn('min-h-11 shrink-0 rounded-full border px-4 text-sm font-bold transition', FOCUS,
              tab === t.value ? 'border-orange-400/40 bg-orange-500 text-navy-900' : 'border-border bg-card text-muted-foreground hover:text-foreground')}>
            {t.label}
          </button>
        ))}
      </div>
      {archivedCount > 0 || archived ? (
        <button type="button" onClick={() => setArchived(!archived)} className={cn('min-h-11 rounded-xl px-2 text-sm font-bold text-orange-text', FOCUS)}>
          {archived ? '‹ Back to chats' : `Archived (${archivedCount})`}
        </button>
      ) : null}
      <p className="sr-only" role="status">{shown.length === 1 ? '1 chat' : `${shown.length} chats`}</p>
      {shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">{emptyLine({ tab, query, archived })}</p>
      ) : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-[1.5rem] border border-border/60 bg-card">
          {shown.map((row) => <ChatListRow key={row.id} row={row} href={hrefFor(row.id)} active={row.id === activeId} onMark={onMark} />)}
        </ul>
      )}
    </div>
  );
}

export function ChatListRow({ row, href, active, onMark }: { row: ChatRow; href: string; active: boolean; onMark?: ChatListProps['onMark'] }) {
  const [menu, setMenu] = useState(false);
  const preview = chatPreview(row);
  const unread = row.unread > 0;
  const mark = (change: { pinned?: boolean; archived?: boolean }) => {
    setMenu(false);
    onMark?.(row.id, change);
  };
  return (
    <li className={cn('relative', active && 'bg-orange-500/10')}>
      <div className="flex items-stretch">
        <a href={href} aria-current={active ? 'page' : undefined} className={cn('flex min-h-[4.75rem] min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-2 transition hover:bg-card-muted/60', FOCUS)}>
          <Avatar name={row.name} kind={row.assistant ? 'assistant' : 'user'} photoUrl={row.photoUrl} size="lg" />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className={cn('truncate text-[15px] text-foreground', unread ? 'font-extrabold' : 'font-bold')}>{row.name}</span>
              <span className={cn('shrink-0 text-xs tabular-nums', unread ? 'font-bold text-foreground' : 'text-muted-foreground')}>{formatWhen(row.lastAt)}</span>
            </span>
            <span className="mt-0.5 flex items-center gap-2">
              <span className="truncate text-xs font-semibold text-muted-foreground">{row.chip}</span>
              {row.state ? <StateChip state={row.state} /> : null}
            </span>
            <span className="mt-1 flex items-center justify-between gap-2">
              <span className={cn('flex min-w-0 items-center gap-1.5 text-sm', unread ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
                {preview.icon ? <MediaIcon kind={preview.icon} /> : null}
                <span className="truncate">{preview.text}</span>
              </span>
              {unread ? (
                <span className="inline-flex min-h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-orange-500 px-1.5 text-[11px] font-extrabold text-navy-900">
                  {row.unread > 99 ? '99+' : row.unread}<span className="sr-only"> unread</span>
                </span>
              ) : row.pinned ? <span className="shrink-0 text-[11px] font-bold text-muted-foreground">Pinned</span> : null}
            </span>
          </span>
        </a>
        {onMark ? (
          <button type="button" aria-expanded={menu} aria-label={`Options for the chat with ${row.name}`} onClick={() => setMenu(!menu)}
            className={cn('flex w-11 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground', FOCUS)}><span aria-hidden>⋯</span></button>
        ) : null}
      </div>
      {menu ? (
        <div className="flex gap-2 border-t border-border/60 px-4 py-2">
          {row.archived ? null : <Button type="button" variant="secondary" onClick={() => mark({ pinned: !row.pinned })}>{row.pinned ? 'Unpin' : 'Pin'}</Button>}
          <Button type="button" variant="secondary" onClick={() => mark({ archived: !row.archived })}>{row.archived ? 'Move back to chats' : 'Archive'}</Button>
        </div>
      ) : null}
    </li>
  );
}

export function ChatListSkeleton() {
  return (
    <div role="status" aria-label="Loading your chats" className="space-y-3">
      <div className="h-11 rounded-full bg-card-muted motion-safe:animate-pulse" />
      <div className="overflow-hidden rounded-[1.5rem] border border-border/60 bg-card">
        {[0, 1, 2, 3].map((n) => (
          <div key={n} className="flex items-center gap-3 border-b border-border/60 px-4 py-4 motion-safe:animate-pulse">
            <div className="size-11 rounded-2xl bg-card-muted" />
            <div className="flex-1 space-y-2"><div className="h-3 w-1/3 rounded bg-card-muted" /><div className="h-3 w-2/3 rounded bg-card-muted" /></div>
          </div>
        ))}
      </div>
    </div>
  );
}
