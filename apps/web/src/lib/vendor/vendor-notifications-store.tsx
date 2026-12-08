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
import { useAuth } from '../auth/auth-provider';
import { webBrowserClient, webSupabaseEnabled } from '../supabase-browser';
import {
  listVendorNotifications,
  markVendorNotificationRead,
  markAllVendorNotificationsRead,
  type RemoteAppNotification,
} from './vendor-notifications-remote';

type VendorNotificationsStore = {
  items: RemoteAppNotification[];
  unreadCount: number;
  ready: boolean;
  markRead: (id: string) => void;
  markAllRead: () => void;
  refresh: () => Promise<void>;
};

const VendorNotificationsContext = createContext<VendorNotificationsStore | null>(null);

export function VendorNotificationsStoreProvider({ children }: { children: ReactNode }) {
  const { user, ready: authReady } = useAuth();
  const remoteOn = webSupabaseEnabled();
  const [items, setItems] = useState<RemoteAppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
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
      setReady(true);
      return;
    }
    const result = await listVendorNotifications(client);
    if (result.ok) {
      setItems(result.items);
      setUnreadCount(result.unreadCount);
    }
    setReady(true);
  }, [remoteOn, user?.id]);

  useEffect(() => {
    if (!authReady) return;
    void refresh();
  }, [authReady, refresh]);

  useEffect(() => {
    const onNotify = (event: Event) => {
      const detail = (event as CustomEvent<{ mode?: string }>).detail;
      if (detail?.mode === 'vendor' || !detail?.mode) {
        if (remoteOn) void refresh();
      }
    };
    window.addEventListener('askalert:notification', onNotify);
    return () => window.removeEventListener('askalert:notification', onNotify);
  }, [refresh, remoteOn]);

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
      void markVendorNotificationRead(client, id);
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
    void markAllVendorNotificationsRead(client);
  }, [remoteOn]);

  const value = useMemo(
    () => ({ items, unreadCount, ready, markRead, markAllRead, refresh }),
    [items, unreadCount, ready, markRead, markAllRead, refresh],
  );

  return (
    <VendorNotificationsContext.Provider value={value}>
      {children}
    </VendorNotificationsContext.Provider>
  );
}

export function useVendorNotificationsStore(): VendorNotificationsStore {
  const ctx = useContext(VendorNotificationsContext);
  if (!ctx) {
    throw new Error(
      'useVendorNotificationsStore must be used within VendorNotificationsStoreProvider',
    );
  }
  return ctx;
}
