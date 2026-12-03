'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Button, Select } from '@askalert/ui';
import { useAdminNotifications } from '../../components/admin-notifications';
import {
  listAdminNotifications,
  markNotificationRead,
  type AdminNotificationItem,
} from '../../lib/admin-notifications';
import { notificationHref } from '../../lib/notification-logic';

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
  const { refresh } = useAdminNotifications();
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

  useEffect(() => {
    void load();
  }, [load]);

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
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Notifications</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Alerts for the Live WhatsApp desk. Phone numbers show the last 4 digits only.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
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
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="flex min-h-11 w-full flex-col rounded-2xl border border-border bg-card px-4 py-3 text-left"
              onClick={() => {
                void openItem(item);
              }}
            >
              <span className="text-sm font-extrabold text-foreground">{item.title}</span>
              <span className="mt-1 text-sm text-muted-foreground">{item.body}</span>
              <span className="mt-2 text-xs font-semibold uppercase tracking-wide text-orange-700">
                {item.readAt ? 'Read' : 'Unread'} · {item.severity}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!loading && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No notifications in this view.</p>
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
