import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';

export type NotificationMode = 'buyer' | 'vendor';
export type PrefChannel = 'email' | 'whatsapp' | 'push';
export type PrefGroup = 'quotes' | 'booking' | 'messages' | 'reminders';

/** The groups under Email and WhatsApp. Push has only its master switch. */
export const PREF_GROUPS: ReadonlyArray<{ key: PrefGroup; label: Record<NotificationMode, string>; hint: Record<NotificationMode, string> }> = [
  { key: 'quotes', label: { buyer: 'Quotes and offers', vendor: 'Quotes and offers' }, hint: { buyer: 'New quotes and updates to them', vendor: 'New leads and answers to your quotes' } },
  { key: 'booking', label: { buyer: 'Booking and payments', vendor: 'Booking and payments' }, hint: { buyer: 'Visits, job progress and reviews', vendor: 'Visits, job progress and payouts' } },
  { key: 'messages', label: { buyer: 'Messages from vendors', vendor: 'Messages from buyers' }, hint: { buyer: 'Replies in your chats', vendor: 'Replies in your chats' } },
  { key: 'reminders', label: { buyer: 'Reminders', vendor: 'Reminders' }, hint: { buyer: 'Nudges about open requests', vendor: 'Open leads and upcoming visits' } },
];

export const LOCKED_LINE = 'Always sent: sign-in, security, payments';

const groupsSchema = z.object({ quotes: z.boolean(), booking: z.boolean(), messages: z.boolean(), reminders: z.boolean() });
const prefsSchema = z.object({
  mode: z.enum(['buyer', 'vendor']),
  email: z.boolean(),
  whatsapp: z.boolean(),
  push: z.boolean(),
  email_groups: groupsSchema,
  whatsapp_groups: groupsSchema,
});
export type NotificationPrefs = z.infer<typeof prefsSchema>;

export const DEFAULT_PREFS = (mode: NotificationMode): NotificationPrefs => ({
  mode,
  email: true,
  whatsapp: true,
  push: true,
  email_groups: { quotes: true, booking: true, messages: true, reminders: true },
  whatsapp_groups: { quotes: true, booking: true, messages: true, reminders: true },
});

/** The settings after one switch changes. Pure, so the page can show it at once and take it back if saving fails. */
export function applyToggle(prefs: NotificationPrefs, channel: PrefChannel, group: PrefGroup | null, on: boolean): NotificationPrefs {
  if (group === null) return { ...prefs, [channel]: on };
  if (channel === 'push') return prefs;
  const key = channel === 'email' ? 'email_groups' : 'whatsapp_groups';
  return { ...prefs, [key]: { ...prefs[key], [group]: on } };
}

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

export type PrefsResult<T> = { ok: true; data: T } | { ok: false };

export async function loadPrefs(client: AskAlertSupabase, mode: NotificationMode): Promise<PrefsResult<NotificationPrefs>> {
  const { data, error } = await remote(client).rpc('get_notification_prefs', { p_mode: mode });
  const parsed = prefsSchema.safeParse(data);
  return !error && parsed.success ? { ok: true, data: parsed.data } : { ok: false };
}

export async function savePref(
  client: AskAlertSupabase, mode: NotificationMode, channel: PrefChannel, group: PrefGroup | null, on: boolean,
): Promise<PrefsResult<NotificationPrefs>> {
  const { data, error } = await remote(client).rpc('set_notification_pref', { p_mode: mode, p_channel: channel, p_group: group, p_on: on });
  const parsed = prefsSchema.safeParse(data);
  return !error && parsed.success ? { ok: true, data: parsed.data } : { ok: false };
}

export async function sendTestPush(client: AskAlertSupabase, mode: NotificationMode): Promise<boolean> {
  const { error } = await remote(client).rpc('notification_send_test', { p_mode: mode });
  return !error;
}

export const settingsPath = (mode: NotificationMode): string =>
  mode === 'vendor' ? '/vendor/notifications/settings/' : '/app/notifications/settings/';

const unsubscribeResultSchema = z.object({ ok: z.literal(true), mode: z.enum(['buyer', 'vendor']), group: z.enum(['quotes', 'booking', 'messages', 'reminders']) });
export type UnsubscribeOutcome =
  | { ok: true; mode: NotificationMode; group: PrefGroup }
  | { ok: false; reason: 'expired' | 'invalid' | 'failed' };

/** Turns the group in the link off. No sign-in: the signed token in the link is the proof. */
export async function confirmUnsubscribe(token: string, supabaseUrl: string, fetchImpl: typeof fetch = fetch): Promise<UnsubscribeOutcome> {
  if (!token || !supabaseUrl) return { ok: false, reason: 'invalid' };
  try {
    const response = await fetchImpl(`${supabaseUrl.replace(/\/$/, '')}/functions/v1/unsubscribe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    if (response.status === 410) return { ok: false, reason: 'expired' };
    if (response.status === 400) return { ok: false, reason: 'invalid' };
    const parsed = unsubscribeResultSchema.safeParse(await response.json().catch(() => null));
    return response.ok && parsed.success ? { ok: true, mode: parsed.data.mode, group: parsed.data.group } : { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}
