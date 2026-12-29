'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  buildPushPayload,
  type NotificationEventType,
} from '@askalert/channels';
import { useAuth } from '../auth/auth-provider';
import { useLiveNotices, useNoticeSound } from '../notifications/live';
import { noticeKind } from '../notifications/kinds';
import { webBrowserClient, webSupabaseEnabled } from '../supabase-browser';
import {
  listRemoteNotifications,
  markAllRemoteNotificationsRead,
  markRemoteNotificationRead,
  type RemoteAppNotification,
} from './notifications-remote'; // buyer_list_notifications RPC

export type AppNotification = RemoteAppNotification;

type NotificationsStore = {
  items: AppNotification[];
  unreadCount: number;
  /** True only when running without Supabase (local empty shell). */
  usingMockFallback: boolean;
  ready: boolean;
  addNotification: (eventType: NotificationEventType, url?: string) => AppNotification;
  markRead: (id: string) => void;
  markAllRead: () => void;
  refresh: () => Promise<void>;
};

const NotificationsContext = createContext<NotificationsStore | null>(null);

export function NotificationsStoreProvider({ children }: { children: ReactNode }) {
  const { user, ready: authReady } = useAuth();
  const remoteOn = webSupabaseEnabled();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  /** True once this person's own list has arrived: only later ones make a sound. */
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(!remoteOn);

  const refresh = useCallback(async () => {
    if (!remoteOn) {
      setReady(true);
      return;
    }
    const client = webBrowserClient();
    if (!client || !user?.id) {
      setItems([]);
      setUnreadCount(0);
      setLoaded(false);
      setReady(true);
      return;
    }
    const result = await listRemoteNotifications(client);
    if (result.ok) {
      setItems(result.items);
      setUnreadCount(result.unreadCount);
      setLoaded(true);
    }
    setReady(true);
  }, [remoteOn, user?.id]);

  useEffect(() => {
    if (!authReady) return;
    void refresh();
  }, [authReady, refresh]);
  useLiveNotices('buyer', user?.id, refresh);
  useNoticeSound(items, loaded, user?.id);

  const addNotification = useCallback((eventType: NotificationEventType, url = '/app/') => {
    const payload = buildPushPayload({ eventType, url });
    const item: AppNotification = {
      id: `n_local_${Date.now()}`,
      eventType,
      kind: noticeKind(eventType),
      title: payload.title,
      body: payload.body,
      url: payload.url,
      createdAt: new Date().toISOString(),
    };
    setItems((current) => [item, ...current]);
    setUnreadCount((count) => count + 1);
    return item;
  }, []);

  useEffect(() => {
    const onNotify = (event: Event) => {
      const detail = (event as CustomEvent<{ eventType?: NotificationEventType; url?: string }>)
        .detail;
      if (!detail?.eventType) {
        return;
      }
      if (remoteOn) {
        void refresh();
        return;
      }
      addNotification(detail.eventType, detail.url);
    };
    window.addEventListener('askalert:notification', onNotify);
    return () => window.removeEventListener('askalert:notification', onNotify);
  }, [addNotification, refresh, remoteOn]);

  const markRead = useCallback(
    (id: string) => {
      setItems((current) =>
        current.map((item) =>
          item.id === id && !item.readAt ? { ...item, readAt: new Date().toISOString() } : item,
        ),
      );
      setUnreadCount((count) => Math.max(0, count - 1));
      if (!remoteOn) return;
      const client = webBrowserClient();
      if (!client) return;
      void markRemoteNotificationRead(client, id);
    },
    [remoteOn],
  );

  const markAllRead = useCallback(() => {
    const now = new Date().toISOString();
    setItems((current) =>
      current.map((item) => (item.readAt ? item : { ...item, readAt: now })),
    );
    setUnreadCount(0);
    if (!remoteOn) return;
    const client = webBrowserClient();
    if (!client) return;
    void markAllRemoteNotificationsRead(client);
  }, [remoteOn]);

  const usingMockFallback = !remoteOn;

  const value = useMemo(
    () => ({
      items,
      unreadCount,
      usingMockFallback,
      ready,
      addNotification,
      markRead,
      markAllRead,
      refresh,
    }),
    [
      items,
      unreadCount,
      usingMockFallback,
      ready,
      addNotification,
      markRead,
      markAllRead,
      refresh,
    ],
  );

  return (
    <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
  );
}

export function useNotificationsStore(): NotificationsStore {
  const ctx = useContext(NotificationsContext);
  if (!ctx) {
    throw new Error('useNotificationsStore must be used within NotificationsStoreProvider');
  }
  return ctx;
}
