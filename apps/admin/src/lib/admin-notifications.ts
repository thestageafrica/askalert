import { adminRpc } from './admin-rpc';
import { adminBrowserClient } from './supabase-browser';
import type { DeskSettingsInput } from './desk-hours';
import { defaultDeskSettings, parseDeskSettings } from './desk-hours';
import type { SoundPrefs } from './admin-sounds';
import { clampVolume, defaultSoundPrefs } from './admin-sounds';

export type AdminNotificationItem = {
  id: string;
  type: string;
  severity: 'info' | 'warn' | 'critical';
  title: string;
  body: string;
  entityType: string | null;
  entityId: string | null;
  deepLink: string | null;
  createdAt: string;
  readAt: string | null;
};

/** Unread notices of one kind: the newest one, and how many there are. */
export type NoticeGroup = AdminNotificationItem & { kind: string; count: number };

export type NotificationList = {
  unread: number;
  attention: number;
  items: AdminNotificationItem[];
  groups: NoticeGroup[];
  /** Seconds until the bell looks again, as the setting says. */
  checkSeconds?: unknown;
  error: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value == null) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function parseItem(value: unknown): AdminNotificationItem | null {
  const row = asRecord(value);
  if (!row || typeof row.id !== 'string') return null;
  const severity = row.severity === 'warn' || row.severity === 'critical' ? row.severity : 'info';
  return {
    id: row.id,
    type: asString(row.type) ?? 'system',
    severity,
    title: asString(row.title) ?? 'AskAlert desk',
    body: asString(row.body) ?? '',
    entityType: asString(row.entityType),
    entityId: asString(row.entityId),
    deepLink: asString(row.deepLink),
    createdAt: asString(row.createdAt) ?? new Date(0).toISOString(),
    readAt: asString(row.readAt),
  };
}

function parseGroups(value: unknown): NoticeGroup[] {
  return (Array.isArray(value) ? value : []).flatMap((raw) => {
    const item = parseItem(raw);
    const row = asRecord(raw);
    return item && typeof row?.kind === 'string' ? [{ ...item, kind: row.kind, count: Number(row.count) || 1 }] : [];
  });
}

export async function markNoticeKindRead(kind: string): Promise<{ ok: boolean }> {
  const client = adminBrowserClient();
  if (!client) return { ok: false };
  return { ok: !(await adminRpc(client, 'admin_mark_notice_kind_read', { p_kind: kind })).error };
}

export async function listAdminNotifications(input?: {
  limit?: number;
  offset?: number;
  unreadOnly?: boolean;
  severity?: string | null;
  type?: string | null;
}): Promise<NotificationList> {
  const empty: NotificationList = { unread: 0, attention: 0, items: [], groups: [], error: null };
  const client = adminBrowserClient();
  if (!client) return { ...empty, error: 'Supabase is not configured.' };

  const result = await adminRpc<unknown>(client, 'admin_list_notifications', {
    p_limit: input?.limit ?? 20,
    p_offset: input?.offset ?? 0,
    p_unread_only: input?.unreadOnly ?? false,
    p_severity: input?.severity || null,
    p_type: input?.type || null,
  });
  if (result.error) return { ...empty, error: result.error.message };

  const payload = asRecord(result.data);
  const itemsRaw = payload && Array.isArray(payload.items) ? payload.items : [];
  return {
    unread: Number(payload?.unread ?? 0) || 0,
    attention: Number(payload?.attention ?? 0) || 0,
    checkSeconds: payload?.check_seconds,
    items: itemsRaw.flatMap((item) => {
      const parsed = parseItem(item);
      return parsed ? [parsed] : [];
    }),
    groups: parseGroups(payload?.groups),
    error: null,
  };
}

export async function markNotificationRead(id: string): Promise<{ ok: boolean; error: string | null }> {
  const client = adminBrowserClient();
  if (!client) return { ok: false, error: 'Supabase is not configured.' };
  const result = await adminRpc(client, 'admin_mark_notification_read', { p_id: id });
  return { ok: !result.error, error: result.error?.message ?? null };
}

export async function markAllNotificationsRead(): Promise<{ ok: boolean; error: string | null }> {
  const client = adminBrowserClient();
  if (!client) return { ok: false, error: 'Supabase is not configured.' };
  const result = await adminRpc(client, 'admin_mark_all_notifications_read');
  return { ok: !result.error, error: result.error?.message ?? null };
}

function dayHours(value: unknown): { start: string; end: string } {
  const row = asRecord(value);
  return {
    start: asString(row?.start) ?? '',
    end: asString(row?.end) ?? '',
  };
}

export async function loadDeskSettings(): Promise<{ settings: DeskSettingsInput; error: string | null }> {
  const fallback = defaultDeskSettings();
  const client = adminBrowserClient();
  if (!client) return { settings: fallback, error: 'Supabase is not configured.' };
  const result = await adminRpc<unknown>(client, 'admin_get_desk_settings');
  if (result.error) return { settings: fallback, error: result.error.message };
  const row = asRecord(result.data);
  const hours = asRecord(row?.businessHours);
  const candidate = {
    timezone: asString(row?.timezone) ?? fallback.timezone,
    businessHours: {
      mon: dayHours(hours?.mon),
      tue: dayHours(hours?.tue),
      wed: dayHours(hours?.wed),
      thu: dayHours(hours?.thu),
      fri: dayHours(hours?.fri),
      sat: dayHours(hours?.sat),
      sun: dayHours(hours?.sun),
    },
    awayMessage: asString(row?.awayMessage) ?? fallback.awayMessage,
    slaWarnMinutes: Number(row?.slaWarnMinutes ?? fallback.slaWarnMinutes),
    slaBreachMinutes: Number(row?.slaBreachMinutes ?? fallback.slaBreachMinutes),
    operationsEmail: asString(row?.operationsEmail) ?? '',
    escalationEnabled: row?.escalationEnabled !== false,
  };
  return { settings: parseDeskSettings(candidate) ?? fallback, error: null };
}

export async function saveDeskSettings(
  settings: DeskSettingsInput,
): Promise<{ ok: boolean; error: string | null }> {
  const client = adminBrowserClient();
  if (!client) return { ok: false, error: 'Supabase is not configured.' };
  const result = await adminRpc(client, 'admin_save_desk_settings', {
    p_timezone: settings.timezone,
    p_business_hours: settings.businessHours,
    p_away_message: settings.awayMessage,
    p_sla_warn_minutes: settings.slaWarnMinutes,
    p_sla_breach_minutes: settings.slaBreachMinutes,
    p_operations_email: settings.operationsEmail,
    p_escalation_enabled: settings.escalationEnabled,
  });
  return { ok: !result.error, error: result.error?.message ?? null };
}

export async function loadSoundSettings(): Promise<{ prefs: SoundPrefs; error: string | null }> {
  const fallback = defaultSoundPrefs();
  const client = adminBrowserClient();
  if (!client) return { prefs: fallback, error: 'Supabase is not configured.' };
  const result = await adminRpc<unknown>(client, 'admin_get_sound_settings');
  if (result.error) return { prefs: fallback, error: result.error.message };
  const row = asRecord(result.data);
  return {
    prefs: {
      enabled: row?.soundEnabled !== false,
      volume: clampVolume(Number(row?.volume ?? fallback.volume)),
      playWhenHidden: row?.playWhenHidden !== false,
    },
    error: null,
  };
}

export async function saveSoundSettings(
  prefs: SoundPrefs,
): Promise<{ ok: boolean; error: string | null }> {
  const client = adminBrowserClient();
  if (!client) return { ok: false, error: 'Supabase is not configured.' };
  const result = await adminRpc(client, 'admin_save_sound_settings', {
    p_sound_enabled: prefs.enabled,
    p_volume: clampVolume(prefs.volume),
    p_play_when_hidden: prefs.playWhenHidden,
  });
  return { ok: !result.error, error: result.error?.message ?? null };
}
