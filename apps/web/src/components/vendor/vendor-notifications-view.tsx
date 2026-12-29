'use client';

import { useVendorNotificationsStore } from '../../lib/vendor/vendor-notifications-store';
import { AppHeader } from '../app/app-header';
import { NoticeList } from '../notifications/notice-list';

export function VendorNotificationsView() {
  const { items, ready, unreadCount, markRead, markAllRead } = useVendorNotificationsStore();
  return (
    <div className="-mt-6 pb-6 md:mt-0">
      <AppHeader title="Notifications" subtitle="Updates on leads, bookings, payments and your account." />
      <div className="pt-5">
        <NoticeList items={items} ready={ready} unreadCount={unreadCount} onRead={markRead} onReadAll={markAllRead} home="/vendor/" settingsHref="/vendor/notifications/settings/"
          empty="New leads, bookings and payments show here as they happen." />
      </div>
    </div>
  );
}
