'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Button, Select } from '@askalert/ui';
import { NotificationGroup, useAdminNotifications } from '../../components/admin-notifications';
import { LoadingRows, PageHeader } from '../../components/admin-ui';
import {
  listAdminNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type AdminNotificationItem,
} from '../../lib/admin-notifications';
import { notificationDays, notificationHref } from '../../lib/notification-logic';

const PAGE_SIZE = 20;

const TYPE_OPTIONS = [
  { value: '', label: 'All types' },
  { value: 'human_requested', label: 'Human requested' },
  { value: 'new_thread', label: 'New thread' },
  { value: 'inbound_waiting', label: 'Inbound waiting' },
  { value: 'assigned_to_you', label: 'Assigned to you' },
  { value: 'sla_warning', label: 'SLA warning' },
  { value: 'sla_breach', label: 'SLA breach' },
  { value: 'handback', label: 'Handback' },
  { value: 'dead_letter_alert', label: 'Dead letter' },
  { value: 'template_failed', label: 'Template' },
  { value: 'token_or_quality_alert', label: 'Token or quality' },
  { value: 'morning_digest', label: 'Morning digest' },
  { value: 'system', label: 'System' },
];

export default function NotificationsPage() {
  const router = useRouter();
  const { refresh, unread, groups } = useAdminNotifications();
  const [items, setItems] = useState<AdminNotificationItem[]>([]);
  const [offset, setOffset] = useState(0);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [severity, setSeverity] = useState('');
  const [type, setType] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await listAdminNotifications({
      limit: PAGE_SIZE,
      offset,
      unreadOnly,
      severity: severity || null,
      type: type || null,
    });
    setLoading(false);
    setError(result.error);
    setItems(result.items);
  }, [offset, unreadOnly, severity, type]);

  // The bell already looks for new ones. When its count changes, this list is read again.
  useEffect(() => {
    void load();
  }, [load, unread]);

  async function openItem(item: AdminNotificationItem) {
    if (!item.readAt) {
      await markNotificationRead(item.id);
      await refresh();
      await load();
    }
    router.push(notificationHref(item.deepLink));
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Notifications" description="Everything that needs the desk: chats, photos to check, payments and system alerts. Times are in Lagos time." />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-foreground">{unread > 0 ? `${groups.length} new${unread > groups.length ? ` (${unread.toLocaleString('en-NG')} notices, the same kind counted once)` : ''}` : 'You are all caught up'}</p>
        <Button variant="secondary" className="min-h-11" disabled={unread === 0} onClick={() => void markAllNotificationsRead().then(() => refresh()).then(() => load())}>Mark all as read</Button>
      </div>
      <div className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-3">
        <Select
          label="Show"
          value={unreadOnly ? 'unread' : 'all'}
          options={[
            { value: 'all', label: 'All' },
            { value: 'unread', label: 'Unread' },
          ]}
          onChange={(event) => {
            setOffset(0);
            setUnreadOnly(event.target.value === 'unread');
          }}
        />
        <Select
          label="Severity"
          value={severity}
          options={[
            { value: '', label: 'Any' },
            { value: 'info', label: 'Info' },
            { value: 'warn', label: 'Warning' },
            { value: 'critical', label: 'Critical' },
          ]}
          onChange={(event) => {
            setOffset(0);
            setSeverity(event.target.value);
          }}
        />
        <Select
          label="Type"
          value={type}
          options={TYPE_OPTIONS}
          onChange={(event) => {
            setOffset(0);
            setType(event.target.value);
          }}
        />
      </div>
      {error ? <p className="text-sm font-semibold text-danger">{error}</p> : null}
      {loading && items.length === 0 ? <LoadingRows /> : null}
      <div className="space-y-6">
        {notificationDays(items, new Date(), 'Africa/Lagos').map((day) => <NotificationGroup key={day.label} page label={day.label} items={day.items} onOpen={(item) => void openItem(item)} />)}
      </div>
      {!loading && items.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">No notifications in this view.</p>
      ) : null}
      <div className="flex gap-2">
        <Button
          variant="secondary"
          disabled={offset === 0 || loading}
          onClick={() => setOffset((current) => Math.max(0, current - PAGE_SIZE))}
        >
          Previous
        </Button>
        <Button
          variant="secondary"
          disabled={loading || items.length < PAGE_SIZE}
          onClick={() => setOffset((current) => current + PAGE_SIZE)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
