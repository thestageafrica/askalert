import {
  listRemoteNotifications,
  markRemoteNotificationRead,
  markAllRemoteNotificationsRead,
  fetchUnreadCount,
  type RemoteAppNotification,
} from '../app/notifications-remote';
import type { AskAlertSupabase } from '@askalert/db';

export type { RemoteAppNotification };

export async function listVendorNotifications(
  client: AskAlertSupabase,
  limit = 40,
) {
  return listRemoteNotifications(client, limit, 'vendor');
}

export async function markVendorNotificationRead(client: AskAlertSupabase, id: string) {
  return markRemoteNotificationRead(client, id);
}

export async function markAllVendorNotificationsRead(client: AskAlertSupabase) {
  return markAllRemoteNotificationsRead(client, 'vendor');
}

export async function fetchVendorUnreadCount(client: AskAlertSupabase): Promise<number> {
  return fetchUnreadCount(client, 'vendor');
}
