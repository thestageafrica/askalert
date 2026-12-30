'use client';

import { RecordPeople } from './record-code';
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
  markNoticeKindRead,
  markNotificationRead,
  type AdminNotificationItem,
  type NoticeGroup,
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
import { combinedTitleCount, notificationDays, notificationHref, notificationTime } from '../lib/notification-logic';
import { NotificationTypeIcon } from './notification-type-icon';

/** How often the bell looks for new notices while the tab is in view. */
export const BELL_EVERY_MS = 45_000;

type NotificationContextValue = {
  unread: number;
  /** Unread notices, one entry for each kind. The bell counts these. */
  groups: NoticeGroup[];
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
  const [groups, setGroups] = useState<NoticeGroup[]>([]);
  const [items, setItems] = useState<AdminNotificationItem[]>([]);
  const [showPrompt, setShowPrompt] = useState(false);
  const seenRef = useRef<Set<string> | null>(null);

  const refresh = useCallback(async () => {
    const list = await listAdminNotifications({ limit: 20 });
    if (list.error) return;
    setUnread(list.unread);
    setAttention(list.attention);
    setItems(list.items);
    setGroups(list.groups);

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
    // Nothing is read while the tab is hidden. Coming back reads at once.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const id = window.setInterval(onVisible, BELL_EVERY_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user, refresh]);

  useEffect(() => {
    const count = combinedTitleCount(groups.length, attention);
    document.title = count > 0 ? `(${count}) AskAlert Admin` : 'AskAlert Admin';
    return () => {
      document.title = 'AskAlert Admin';
    };
  }, [groups.length, attention]);

  useEffect(() => {
    if (soundUnlocked() || soundPromptDismissed()) return;
    const onPointer = () => setShowPrompt(true);
    // After the tap is done. On pointerdown the prompt could open under the finger and take the tap.
    window.addEventListener('click', onPointer, { once: true });
    return () => window.removeEventListener('click', onPointer);
  }, []);

  const applySoundPrefs = useCallback((prefs: SoundPrefs) => {
    writeSoundPrefs(prefs);
  }, []);

  const value = useMemo(
    () => ({ unread, groups, attention, refresh, applySoundPrefs }),
    [unread, groups, attention, refresh, applySoundPrefs],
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
  const { unread, groups, refresh } = useAdminNotifications();
  const items = useContext(NotificationItemsContext);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const days = notificationDays(items.filter((item) => item.readAt), new Date(), 'Africa/Lagos');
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
        aria-label={groups.length > 0 ? `Notifications, ${groups.length} new` : 'Notifications'}
        aria-expanded={open}
        onClick={() => {
          if (!open) void refresh();
          setOpen(!open);
        }}
      >
        <BellGlyph />
        {groups.length > 0 ? (
          <span className="absolute -right-1 -top-1 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-orange-500 px-1 text-[10px] font-extrabold text-navy-900">
            {groups.length > 99 ? '99+' : groups.length}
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
            <div className="flex items-center justify-between gap-2 border-b border-border px-2 pb-1">
              <p className="text-base font-extrabold text-foreground">Notifications{groups.length > 0 ? <span className="ml-2 rounded-full bg-orange-500 px-2 py-0.5 text-xs font-extrabold text-navy-900">{groups.length} new</span> : null}
                {unread > groups.length ? <span className="block text-xs font-normal text-muted-foreground">{unread.toLocaleString('en-NG')} notices. The same kind is shown once.</span> : null}
              </p>
              <button
                type="button"
                disabled={unread === 0}
                className="min-h-11 rounded-lg px-2 text-sm font-bold text-orange-text disabled:text-muted-foreground"
                onClick={() => {
                  void markAllNotificationsRead().then(() => refresh());
                }}
              >
                Mark all as read
              </button>
            </div>
            <div className="max-h-[min(52vh,22rem)] overflow-y-auto aa-scroll sm:max-h-96">
              <NoticeGroups groups={groups} onOpen={openItem} onRead={(kind) => void markNoticeKindRead(kind).then(() => refresh())} />
              {items.length === 0 && groups.length === 0 ? (
                <p className="px-2 py-6 text-sm text-muted-foreground">You’re all caught up.</p>
              ) : (
                days.map((day) => <NotificationGroup key={day.label} label={day.label} items={day.items} onOpen={openItem} />)
              )}
            </div>
            <Link
              href="/notifications"
              className="mt-1 flex min-h-11 items-center justify-center rounded-xl border-t border-border text-sm font-bold text-foreground hover:bg-surface-subtle"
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

/** Unread notices, one line for each kind, so forty of the same do not hide the others. */
function NoticeGroups({ groups, onOpen, onRead }: { groups: NoticeGroup[]; onOpen: (item: AdminNotificationItem) => void; onRead: (kind: string) => void }) {
  if (groups.length === 0) return null;
  return (
    <section aria-label="New">
      {groups.map((group) => (
        <div key={group.kind}>
          <NotificationGroup label="" items={[group]} onOpen={onOpen} />
          {group.count > 1 ? <button type="button" className="-mt-1 mb-1 ml-12 inline-flex min-h-11 items-center text-xs font-bold text-orange-text underline" onClick={() => onRead(group.kind)}>{group.count} like this. Mark them as read</button> : null}
        </div>
      ))}
    </section>
  );
}

export function NotificationGroup({ label, items, onOpen, page = false }: {
  label: string;
  items: AdminNotificationItem[];
  onOpen: (item: AdminNotificationItem) => void;
  /** The full page shows whole texts; the bell keeps them short. */
  page?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={label || undefined} className={page ? '' : 'mb-1'}>
      {label ? <h2 className={cn('text-foreground', page ? 'mb-2 text-base font-extrabold' : 'sticky top-0 z-10 bg-card px-2 py-2 text-xs font-bold text-muted-foreground')}>{label}</h2> : null}
      <ul className={page ? 'overflow-hidden rounded-2xl border border-border bg-card' : 'space-y-0.5'}>
        {items.map((item, index) => (
          <li key={item.id} className={cn(page && index > 0 && 'border-t border-border')}>
            <button type="button" onClick={() => onOpen(item)}
              className={cn('flex w-full items-start gap-3 text-left transition hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500 dark:hover:bg-card-muted', page ? 'px-4 py-4' : 'rounded-xl px-2 py-2.5', !item.readAt && 'bg-orange-500/8')}>
              <NotificationTypeIcon type={item.type} severity={item.severity} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span className={cn('min-w-0 text-sm text-foreground', item.readAt ? 'font-semibold' : 'font-extrabold')}>{item.title}</span>
                  <time dateTime={item.createdAt} className="shrink-0 text-xs tabular-nums text-muted-foreground">{notificationTime(item.createdAt, 'Africa/Lagos')}</time>
                </span>
                <span className={cn('mt-0.5 block break-words text-muted-foreground', page ? 'text-sm' : 'line-clamp-3 text-xs')}>{item.body}</span>
                {item.deepLink?.startsWith('/health/?tab=whatsapp') ? <span className="mt-1 block text-sm font-bold text-orange-text underline">See the failed messages</span> : null}
                <RecordPeople id={item.entityId} />
                {item.severity === 'info' ? null : <span className={cn('mt-1.5 inline-block rounded-full px-2 py-0.5 text-xs font-bold text-foreground', item.severity === 'critical' ? 'bg-danger/15' : 'bg-warning/15')}>{item.severity === 'critical' ? 'Critical' : 'Warning'}</span>}
              </span>
              {item.readAt ? null : <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-orange-500"><span className="sr-only">Unread</span></span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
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
