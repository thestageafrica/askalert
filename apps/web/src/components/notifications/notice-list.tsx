'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import type { RemoteAppNotification } from '../../lib/app/notifications-remote';
import type { NoticeKind } from '../../lib/notifications/kinds';
import { setSoundOn, soundOn } from '../../lib/notifications/sound';
import { MenuIcon, type MenuIconName } from '../app/menu-parts';

const PICTURE: Record<NoticeKind, { icon: MenuIconName; tone: string }> = {
  money: { icon: 'money', tone: 'bg-success/15 text-foreground' },
  booking: { icon: 'bookings', tone: 'bg-orange-500/15 text-orange-text' },
  quote: { icon: 'quote', tone: 'bg-orange-500/15 text-orange-text' },
  rating: { icon: 'heart', tone: 'bg-orange-500/15 text-orange-text' },
  photo: { icon: 'person', tone: 'bg-card-muted text-foreground' },
  support: { icon: 'support', tone: 'bg-warning/15 text-foreground' },
  plan: { icon: 'plan', tone: 'bg-card-muted text-foreground' },
  other: { icon: 'bell', tone: 'bg-card-muted text-foreground' },
};
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === new Date().toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long' });
}
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit', hour12: true });

/** The notices of one side of the app, newest first, by day. New ones arrive while it is open. */
export function NoticeList({ items, ready, unreadCount, onRead, onReadAll, home, settingsHref, empty }: {
  items: readonly RemoteAppNotification[];
  ready: boolean;
  unreadCount: number;
  onRead: (id: string) => void;
  onReadAll: () => void;
  home: string;
  settingsHref: string;
  empty: string;
}) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [sound, setSound] = useState(true);
  useEffect(() => setSound(soundOn()), []);
  const days = useMemo(() => {
    const found = new Map<string, RemoteAppNotification[]>();
    for (const item of items) {
      if (unreadOnly && item.readAt) continue;
      const day = dayLabel(item.createdAt);
      found.set(day, [...(found.get(day) ?? []), item]);
    }
    return [...found];
  }, [items, unreadOnly]);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Show" className="flex rounded-full border border-border bg-card p-1">
          {([['All', false], ['Unread', true]] as const).map(([label, value]) => (
            <button key={label} type="button" aria-pressed={unreadOnly === value} onClick={() => setUnreadOnly(value)}
              className={cn('min-h-11 rounded-full px-4 text-sm font-bold transition', FOCUS, unreadOnly === value ? 'bg-navy-950 text-surface dark:bg-navy-700' : 'text-muted-foreground')}>
              {label}{value && unreadCount > 0 ? ` (${unreadCount})` : ''}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <button type="button" aria-pressed={sound} aria-label="Sound for new notifications" onClick={() => { setSoundOn(!sound); setSound(!sound); }}
            className={cn('flex size-11 items-center justify-center rounded-full border border-border bg-card text-foreground', FOCUS)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M4 10v4h4l5 4V6L8 10H4Z" /><path d={sound ? 'M16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11' : 'm17 10 4 4m0-4-4 4'} />
            </svg>
          </button>
          <Link href={settingsHref} aria-label="Notification settings" className={cn('flex size-11 items-center justify-center rounded-full border border-border bg-card text-foreground', FOCUS)}><MenuIcon name="settings" /></Link>
        </div>
      </div>
      {unreadCount > 0 ? <button type="button" onClick={onReadAll} className={cn('min-h-11 rounded-lg text-sm font-bold text-orange-text underline underline-offset-4', FOCUS)}>Mark all as read</button> : null}

      <div aria-live="polite" className="sr-only">{unreadCount > 0 ? `${unreadCount} unread` : ''}</div>
      {!ready ? (
        <div role="status" aria-label="Loading notifications" className="space-y-2">{[0, 1, 2, 3].map((n) => <div key={n} className="h-20 rounded-3xl bg-card-muted motion-safe:animate-pulse" />)}</div>
      ) : days.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-border bg-card px-6 py-12 text-center">
          <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-orange-500/15 text-orange-text"><MenuIcon name="bell" size={26} /></span>
          <p className="mt-4 text-base font-extrabold text-foreground">{unreadOnly && items.length ? 'You have read everything' : 'Nothing here yet'}</p>
          <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">{unreadOnly && items.length ? 'New notifications show here as they arrive.' : empty}</p>
          {items.length ? null : <Button href={home} className="mt-5">Back home</Button>}
        </div>
      ) : days.map(([day, list]) => (
        <section key={day} aria-label={day}>
          <h2 className="mb-2 px-1 text-sm font-extrabold text-foreground">{day}</h2>
          <ul className="overflow-hidden rounded-3xl border border-border/60 bg-card shadow-sm">
            {list.map((item, index) => {
              const picture = PICTURE[item.kind];
              return (
                <li key={item.id} className={cn(index > 0 && 'border-t border-border/50')}>
                  <Link href={item.url || home} onClick={() => { if (!item.readAt) onRead(item.id); }}
                    className={cn('flex gap-3 p-4 transition hover:bg-card-muted/60 focus-visible:ring-inset', FOCUS, !item.readAt && 'bg-orange-500/8')}>
                    <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-2xl', picture.tone)}><MenuIcon name={picture.icon} size={22} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className={cn('min-w-0 text-sm text-foreground', item.readAt ? 'font-semibold' : 'font-extrabold')}>{item.title}</span>
                        <time dateTime={item.createdAt} className="shrink-0 text-xs text-muted-foreground">{time(item.createdAt)}</time>
                      </span>
                      <span className="mt-0.5 block break-words text-sm leading-relaxed text-muted-foreground">{item.body}</span>
                    </span>
                    {item.readAt ? null : <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-orange-500"><span className="sr-only">Unread</span></span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
