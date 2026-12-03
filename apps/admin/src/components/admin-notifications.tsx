'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button, cn } from '@askalert/ui';
import { useAdminAuth } from '../lib/admin-auth';
import {
  listAdminNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type AdminNotificationItem,
} from '../lib/admin-notifications';
import {
  dismissSoundPrompt,
  playAdminSound,
  soundPromptDismissed,
  soundUnlocked,
  unlockAdminSounds,
  writeSoundPrefs,
  type SoundPrefs,
} from '../lib/admin-sounds';
import { combinedTitleCount, groupNotificationsByDay, notificationHref } from '../lib/notification-logic';

type NotificationContextValue = {
  unread: number;
  attention: number;
  refresh: () => Promise<void>;
  applySoundPrefs: (prefs: SoundPrefs) => void;
};

const NotificationContext = createContext<NotificationContextValue | null>(null);

export function useAdminNotifications(): NotificationContextValue {
  const value = useContext(NotificationContext);
  if (!value) {
    throw new Error('Admin notifications are only available inside the admin shell.');
  }
  return value;
}

export function AdminNotificationProvider({ children }: { children: ReactNode }) {
  const { user } = useAdminAuth();
  const [unread, setUnread] = useState(0);
  const [attention, setAttention] = useState(0);
  const [items, setItems] = useState<AdminNotificationItem[]>([]);
  const [showPrompt, setShowPrompt] = useState(false);
  const seenRef = useRef<Set<string> | null>(null);

  const refresh = useCallback(async () => {
    const list = await listAdminNotifications({ limit: 20 });
    if (list.error) return;
    setUnread(list.unread);
    setAttention(list.attention);
    setItems(list.items);

    const seen = seenRef.current;
    if (!seen) {
      seenRef.current = new Set(list.items.map((item) => item.id));
      return;
    }
    const path = window.location.pathname;
    const onWhatsapp = path.startsWith('/whatsapp');
    for (const item of list.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      if (item.readAt) continue;
      if (onWhatsapp && (item.type === 'inbound_waiting' || item.type === 'new_thread')) continue;
      playAdminSound('general', {
        eventId: `ntf:${item.id}`,
        entityId: item.entityId,
        title: item.title,
        body: item.body,
      });
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    void refresh();
    const id = window.setInterval(() => {
      void refresh();
    }, 5000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user, refresh]);

  useEffect(() => {
    const count = combinedTitleCount(unread, attention);
    document.title = count > 0 ? `(${count}) AskAlert Admin` : 'AskAlert Admin';
    return () => {
      document.title = 'AskAlert Admin';
    };
  }, [unread, attention]);

  useEffect(() => {
    if (soundUnlocked() || soundPromptDismissed()) return;
    const onPointer = () => setShowPrompt(true);
    window.addEventListener('pointerdown', onPointer, { once: true });
    return () => window.removeEventListener('pointerdown', onPointer);
  }, []);

  const applySoundPrefs = useCallback((prefs: SoundPrefs) => {
    writeSoundPrefs(prefs);
  }, []);

  const value = useMemo(
    () => ({ unread, attention, refresh, applySoundPrefs }),
    [unread, attention, refresh, applySoundPrefs],
  );

  return (
    <NotificationContext.Provider value={value}>
      <NotificationItemsContext.Provider value={items}>{children}</NotificationItemsContext.Provider>
      {showPrompt ? (
        <div className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-lg flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-lg sm:flex-row sm:items-center">
          <p className="text-sm text-foreground">
            Enable sounds so a new buyer alert can chime. Browsers block audio until you allow it.
          </p>
          <div className="flex gap-2">
            <Button
              className="min-h-11"
              onClick={() => {
                unlockAdminSounds();
                setShowPrompt(false);
              }}
            >
              Enable sounds
            </Button>
            <Button
              variant="secondary"
              className="min-h-11"
              onClick={() => {
                dismissSoundPrompt();
                setShowPrompt(false);
              }}
            >
              Not now
            </Button>
          </div>
        </div>
      ) : null}
    </NotificationContext.Provider>
  );
}

const NotificationItemsContext = createContext<AdminNotificationItem[]>([]);

export function NotificationBell({ tone = 'default' }: { tone?: 'default' | 'header' }) {
  const { unread, refresh } = useAdminNotifications();
  const items = useContext(NotificationItemsContext);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const grouped = groupNotificationsByDay(items, new Date(), 'Africa/Lagos');
  const headerTone = tone === 'header';

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (!rootRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    // Defer so the opening click does not immediately dismiss the panel.
    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', onPointer);
      window.addEventListener('keydown', onKey);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function openItem(item: AdminNotificationItem) {
    setOpen(false);
    if (!item.readAt) {
      await markNotificationRead(item.id);
      await refresh();
    }
    router.push(notificationHref(item.deepLink));
  }

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        className={cn(
          'relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border',
          headerTone
            ? 'border-surface/20 bg-surface/10 text-surface lg:border-border lg:bg-surface lg:text-foreground'
            : 'border-border bg-surface text-foreground',
        )}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <BellGlyph />
        {unread > 0 ? (
          <span className="absolute -right-1 -top-1 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-orange-500 px-1 text-[10px] font-extrabold text-navy-900">
            {unread > 99 ? '99+' : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <>
          <button
            type="button"
            aria-label="Close notifications"
            className="fixed inset-0 z-[45] bg-navy-950/40 sm:hidden"
            onClick={() => setOpen(false)}
          />
          <div className="fixed inset-x-3 top-[4.25rem] z-[50] max-h-[min(70vh,28rem)] overflow-hidden rounded-2xl border border-border bg-card p-2 shadow-lg sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:max-h-none sm:w-[min(22rem,calc(100vw-2rem))]">
            <div className="flex items-center justify-between gap-2 px-2 py-1">
              <p className="text-sm font-extrabold text-foreground">Notifications</p>
              <button
                type="button"
                className="min-h-11 px-2 text-xs font-bold text-orange-700"
                onClick={() => {
                  void markAllNotificationsRead().then(() => refresh());
                }}
              >
                Mark all read
              </button>
            </div>
            <div className="max-h-[min(52vh,22rem)] overflow-y-auto aa-scroll sm:max-h-96">
              {items.length === 0 ? (
                <p className="px-2 py-6 text-sm text-muted-foreground">You’re all caught up.</p>
              ) : (
                <>
                  <NotificationGroup label="Today" items={grouped.today} onOpen={openItem} />
                  <NotificationGroup label="Earlier" items={grouped.earlier} onOpen={openItem} />
                </>
              )}
            </div>
            <Link
              href="/notifications"
              className="mt-1 flex min-h-11 items-center justify-center rounded-xl text-sm font-bold text-navy-900 hover:bg-surface-subtle dark:text-surface"
              onClick={() => setOpen(false)}
            >
              View all
            </Link>
          </div>
        </>
      ) : null}
    </div>
  );
}

function NotificationGroup({
  label,
  items,
  onOpen,
}: {
  label: string;
  items: AdminNotificationItem[];
  onOpen: (item: AdminNotificationItem) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mb-2">
      <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </p>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="flex min-h-11 w-full items-start gap-2 rounded-xl px-2 py-2 text-left hover:bg-surface-subtle"
              onClick={() => onOpen(item)}
            >
              <SeverityDot severity={item.severity} />
              <span className="min-w-0">
                <span className={cn('block text-sm text-foreground', item.readAt ? 'font-medium' : 'font-extrabold')}>
                  {item.title}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{item.body}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SeverityDot({ severity }: { severity: AdminNotificationItem['severity'] }) {
  return (
    <span
      className={cn(
        'mt-1.5 size-2.5 shrink-0 rounded-full',
        severity === 'critical' ? 'bg-danger' : severity === 'warn' ? 'bg-orange-500' : 'bg-navy-700',
      )}
      aria-hidden
    />
  );
}

function BellGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 9a6 6 0 1 1 12 0c0 3.5 1.5 5 2 6H4c.5-1 2-2.5 2-6Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M10 19a2 2 0 0 0 4 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
