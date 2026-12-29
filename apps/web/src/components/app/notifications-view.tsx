'use client';

import { useNotificationsStore } from '../../lib/app/notifications-store';
import { NoticeList } from '../notifications/notice-list';
import { AppHeader } from './app-header';

export function NotificationsView() {
  const { items, ready, unreadCount, markRead, markAllRead } = useNotificationsStore();
  return (
    <div className="pb-6">
      <AppHeader title="Notifications" subtitle="Updates from your requests, bookings and payments." />
      <div className="pt-5">
        <NoticeList items={items} ready={ready} unreadCount={unreadCount} onRead={markRead} onReadAll={markAllRead} home="/app/" settingsHref="/app/notifications/settings/"
          empty="Quotes, booking updates and payments show here as they happen." />
      </div>
    </div>
  );
}
