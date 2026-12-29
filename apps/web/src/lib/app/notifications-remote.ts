import type { SupabaseClient } from '@supabase/supabase-js';
import type { AskAlertSupabase } from '@askalert/db';
import { z } from 'zod';
import type { NotificationEventType } from '@askalert/channels';
import { noticeKind, type NoticeKind } from '../notifications/kinds';

export type RemoteAppNotification = {
  id: string;
  eventType: NotificationEventType;
  kind: NoticeKind;
  title: string;
  body: string;
  url: string;
  createdAt: string;
  readAt?: string;
};

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

const notificationRowSchema = z.object({
  id: z.string(),
  event_type: z.string(),
  title: z.string(),
  body: z.string(),
  url: z.string(),
  read_at: z.string().nullable().optional(),
  created_at: z.string(),
});

const listSchema = z.object({
  items: z.array(notificationRowSchema).default([]),
  unread_count: z.number().int().nonnegative().default(0),
});

function asEventType(value: string): NotificationEventType {
  switch (value) {
    case 'booking_confirmed':
    case 'payment_issue':
    case 'quotes_ready':
    case 'vendor_replied':
    case 'reminder':
    case 'tip':
      return value;
    default:
      return 'reminder';
  }
}

function modeHome(mode: 'buyer' | 'vendor'): string {
  return mode === 'vendor' ? '/vendor/' : '/app/';
}

/** Keep notification deep links on the correct mode path. */
function modeAwareUrl(url: string | null | undefined, mode: 'buyer' | 'vendor'): string {
  const fallback = modeHome(mode);
  const raw = (url ?? '').trim();
  if (!raw) return fallback;
  if (mode === 'vendor') {
    if (raw === '/app/' || raw === '/app') return '/vendor/';
    if (raw.startsWith('/app/')) return `/vendor/${raw.slice('/app/'.length)}`;
  }
  return raw;
}

function toAppNotification(
  row: z.infer<typeof notificationRowSchema>,
  mode: 'buyer' | 'vendor',
): RemoteAppNotification {
  return {
    id: row.id,
    eventType: asEventType(row.event_type),
    kind: noticeKind(row.event_type),
    title: row.title,
    body: row.body,
    url: modeAwareUrl(row.url, mode),
    createdAt: row.created_at,
    readAt: row.read_at ?? undefined,
  };
}

export async function listRemoteNotifications(
  client: AskAlertSupabase,
  limit = 40,
  mode: 'buyer' | 'vendor' = 'buyer',
): Promise<
  | { ok: true; items: RemoteAppNotification[]; unreadCount: number }
  | { ok: false; error: string }
> {
  const { data, error } = await remote(client).rpc('notification_list', {
    p_mode: mode,
    p_limit: limit,
    p_offset: 0,
  });
  if (error) {
    return { ok: false, error: 'Could not load notifications right now.' };
  }
  const parsed = listSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Notifications came back in an unexpected format.' };
  }
  return {
    ok: true,
    items: parsed.data.items.map((row) => toAppNotification(row, mode)),
    unreadCount: parsed.data.unread_count,
  };
}

export async function markRemoteNotificationRead(
  client: AskAlertSupabase,
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('notification_mark_read', {
    p_id: id,
  });
  if (error) {
    return { ok: false, error: 'Could not mark that notification as read.' };
  }
  return { ok: true };
}

export async function markAllRemoteNotificationsRead(
  client: AskAlertSupabase,
  mode: 'buyer' | 'vendor' = 'buyer',
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await remote(client).rpc('notification_mark_all_read', { p_mode: mode });
  if (error) {
    return { ok: false, error: 'Could not mark notifications as read.' };
  }
  return { ok: true };
}

export async function fetchUnreadCount(
  client: AskAlertSupabase,
  mode: 'buyer' | 'vendor',
): Promise<number> {
  const { data, error } = await remote(client).rpc('notification_unread', { p_mode: mode });
  if (error || typeof data !== 'number') return 0;
  return data as number;
}
