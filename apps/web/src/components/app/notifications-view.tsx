'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { Button, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { useNotificationsStore, type AppNotification } from '../../lib/app/notifications-store';

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'short' });
}

function groupByDay(items: AppNotification[]): Array<{ day: string; items: AppNotification[] }> {
  const groups: Array<{ day: string; items: AppNotification[] }> = [];
  for (const item of items) {
    const day = dayLabel(item.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.day === day) {
      last.items.push(item);
    } else {
      groups.push({ day, items: [item] });
    }
  }
  return groups;
}

export function NotificationsView() {
  const { items, unreadCount, markRead, markAllRead } = useNotificationsStore();
  const groups = useMemo(() => groupByDay(items), [items]);

  return (
    <div>
      <AppHeader
        title="Notifications"
        subtitle="Updates from your requests and bookings."
        action={
          unreadCount > 0 ? (
            <button
              type="button"
              className="rounded-full border border-surface/20 px-3 py-2 text-xs font-bold text-surface"
              onClick={markAllRead}
            >
              Mark all read
            </button>
          ) : null
        }
      />
      <div className="pt-2">
        {items.length === 0 ? (
          <div className="mx-4 rounded-[1.5rem] border border-dashed border-border bg-card p-8 text-center">
            <p className="text-2xl" aria-hidden>🔔</p>
            <p className="mt-3 text-sm font-semibold text-foreground">No notifications yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Quotes, booking updates and vendor replies will appear here.
            </p>
            <Button href="/app/" className="mt-5">
              Back home
            </Button>
          </div>
        ) : (
          <div className="space-y-6 px-4">
            {groups.map((group) => (
              <div key={group.day}>
                <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                  {group.day}
                </p>
                <div className="space-y-2">
                  {group.items.map((item) => (
                    <Link
                      key={item.id}
                      href={item.url}
                      onClick={() => markRead(item.id)}
                      className={cn(
                        'block rounded-[1.4rem] border p-4 transition hover:-translate-y-0.5',
                        item.readAt
                          ? 'border-border/60 bg-card'
                          : 'border-orange-500/30 bg-gradient-to-br from-orange-500/8 to-card',
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm font-extrabold text-foreground">{item.title}</p>
                        {!item.readAt ? (
                          <span className="mt-1 size-2 shrink-0 rounded-full bg-orange-500" aria-label="Unread" />
                        ) : null}
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">{item.body}</p>
                      <p className="mt-2 text-xs text-muted-foreground">
                        {new Date(item.createdAt).toLocaleTimeString('en-NG', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
