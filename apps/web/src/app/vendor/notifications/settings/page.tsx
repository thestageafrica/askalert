import type { Metadata } from 'next';
import { NotificationSettingsView } from '../../../../components/notifications/notification-settings-view';

export const metadata: Metadata = { title: 'Notification settings' };

export default function VendorNotificationSettingsPage() {
  return <NotificationSettingsView mode="vendor" />;
}
