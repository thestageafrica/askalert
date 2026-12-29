'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, cn } from '@askalert/ui';
import type { ChatState } from '../../lib/chat/chat-list';
import { Avatar } from '../app/avatar';
import { ChatBackButton } from '../app/chat-back-button';
import { StateChip } from './chat-chips';
import { Composer, type ComposerProps } from './composer';
import { MessageList, type MessageListProps } from './message-list';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
export type MenuItem = { label: string; href: string } | { label: string; onSelect: () => void };

export type ChatScreenProps = {
  title: string;
  photoUrl: string | null;
  assistant: boolean;
  chip: string;
  state: ChatState | null;
  backHref: string;
  menu: readonly MenuItem[];
  /** Beside the menu, such as taking over from Autopilot. */
  action?: ReactNode;
  /** Under the header: who can see contact details. */
  privacy: string;
  status: 'loading' | 'ready' | 'failed';
  onReload: () => void;
  notice: string | null;
  list: MessageListProps;
  composer: Omit<ComposerProps, 'mode'>;
  /** In place of the message box, when this person cannot write here. */
  closed?: ReactNode;
  /** The chat list beside the chat, on a wide screen. */
  rail: ReactNode;
};

export function ChatScreen(p: ChatScreenProps) {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-surface-subtle dark:bg-transparent lg:grid lg:h-[calc(100dvh-6rem)] lg:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)] lg:gap-4 lg:p-4">
      <aside aria-label="Your chats" className="aa-scroll hidden overflow-y-auto lg:block">{p.rail}</aside>
      <section aria-label={`Chat with ${p.title}`} className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card lg:rounded-[1.5rem] lg:border lg:border-border/60">
        <header className="flex items-center gap-2 border-b border-border/70 px-3 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top))]">
          <ChatBackButton href={p.backHref} label="Back to all chats" className="lg:hidden" />
          <Avatar name={p.title} kind={p.assistant ? 'assistant' : 'user'} photoUrl={p.photoUrl} size="md" className="shrink-0" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-extrabold leading-tight text-foreground">{p.title}</h1>
            <p className="mt-0.5 flex items-center gap-2">
              <span className="truncate text-xs font-semibold text-muted-foreground">{p.chip}</span>
              {p.state ? <StateChip state={p.state} /> : null}
            </p>
          </div>
          {p.action}
          <ChatMenu items={p.menu} />
        </header>
        <p className="border-b border-border/50 px-4 py-1.5 text-center text-xs text-muted-foreground">{p.privacy}</p>
        {p.status === 'ready' ? <MessageList {...p.list} /> : (
          <div className="flex min-h-0 flex-1 flex-col justify-end gap-3 p-4">
            {p.status === 'loading' ? (
              <div role="status" aria-label="Loading messages" className="space-y-3 motion-safe:animate-pulse">
                <div className="h-12 w-2/3 rounded-2xl bg-card-muted" /><div className="ml-auto h-12 w-1/2 rounded-2xl bg-card-muted" /><div className="h-20 w-3/5 rounded-2xl bg-card-muted" />
              </div>
            ) : (
              <div role="alert" className="m-auto text-center">
                <p className="text-sm font-bold">This chat did not load.</p>
                <p className="mt-1 text-sm text-muted-foreground">Check your connection, then try again.</p>
                <Button type="button" variant="secondary" className="mt-4" onClick={p.onReload}>Try again</Button>
              </div>
            )}
          </div>
        )}
        {p.notice ? <p role="status" className="border-t border-border/60 px-4 py-2 text-xs font-semibold text-foreground">{p.notice}</p> : null}
        <div className="border-t border-border/70 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5">{p.closed ?? <Composer mode={p.list.mode} {...p.composer} />}</div>
      </section>
    </div>
  );
}

function ChatMenu({ items }: { items: readonly MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[data-item]')?.focus();
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !root.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', close);
    window.addEventListener('pointerdown', close);
    return () => {
      window.removeEventListener('keydown', close);
      window.removeEventListener('pointerdown', close);
    };
  }, [open]);
  const line = cn('flex min-h-11 w-full items-center px-4 text-left text-sm font-semibold text-foreground hover:bg-card-muted', FOCUS);
  return (
    <div ref={root} className="relative shrink-0">
      <button type="button" aria-expanded={open} aria-label="Chat options" onClick={() => setOpen(!open)} className={cn('flex size-11 items-center justify-center rounded-full text-foreground hover:bg-card-muted', FOCUS)}><span aria-hidden>⋯</span></button>
      {open ? (
        <ul className="absolute right-0 top-12 z-20 w-60 overflow-hidden rounded-2xl border border-border bg-card py-1 shadow-lg">
          {items.map((item) => (
            <li key={item.label}>
              {'href' in item ? <a data-item href={item.href} className={line}>{item.label}</a> : (
                <button data-item type="button" className={line} onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}>{item.label}</button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
