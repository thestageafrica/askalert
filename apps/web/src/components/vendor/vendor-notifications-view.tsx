'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { Button, cn } from '@askalert/ui';
import { useVendorNotificationsStore } from '../../lib/vendor/vendor-notifications-store';
import type { RemoteAppNotification } from '../../lib/vendor/vendor-notifications-remote';

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'short' });
}

function groupByDay(
  items: RemoteAppNotification[],
): Array<{ day: string; items: RemoteAppNotification[] }> {
  const groups: Array<{ day: string; items: RemoteAppNotification[] }> = [];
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

export function VendorNotificationsView() {
  const { items, unreadCount, markRead, markAllRead } = useVendorNotificationsStore();
  const groups = useMemo(() => groupByDay(items), [items]);

  return (
    <div>
      <div className="mb-6 flex items-start justify-between gap-4 px-0">
        <div>
          <h1 className="text-xl font-extrabold text-foreground">Notifications</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Updates on leads, bookings and your vendor account.
          </p>
          <Link href="/vendor/notifications/settings/" className="mt-1 inline-flex min-h-11 items-center text-sm font-bold text-orange-600">
            Notification settings
          </Link>
        </div>
        {unreadCount > 0 ? (
          <button
            type="button"
            className="shrink-0 rounded-full border border-border px-3 py-2 text-xs font-bold text-muted-foreground transition hover:border-foreground hover:text-foreground"
            onClick={markAllRead}
          >
            Mark all read
          </button>
        ) : null}
      </div>

      <div className="pt-2">
        {items.length === 0 ? (
          <div className="mx-0 rounded-[1.5rem] border border-dashed border-border bg-card p-8 text-center">
            <p className="text-2xl" aria-hidden>🔔</p>
            <p className="mt-3 text-sm font-semibold text-foreground">No notifications yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Lead alerts, booking updates and account events will appear here.
            </p>
            <Button href="/vendor/" className="mt-5">
              Back home
            </Button>
          </div>
        ) : (
          <div className="space-y-6">
            {groups.map((group) => (
              <div key={group.day}>
                <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                  {group.day}
                </p>
                <div className="space-y-2">
                  {group.items.map((item) => (
                    <Link
                      key={item.id}
                      href={item.url || '/vendor/'}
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
                          <span
                            className="mt-1 size-2 shrink-0 rounded-full bg-orange-500"
                            aria-label="Unread"
                          />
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
