import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';

export type NotificationMode = 'buyer' | 'vendor';
export type PrefChannel = 'email' | 'whatsapp' | 'push';
export type PrefGroup = 'quotes' | 'booking' | 'messages' | 'reminders';

/** The groups under Email and WhatsApp. Push has only its master switch. */
export const PREF_GROUPS: ReadonlyArray<{ key: PrefGroup; label: Record<NotificationMode, string>; hint: Record<NotificationMode, string>; /** Where WhatsApp carries less than email. */ whatsappHint?: Partial<Record<NotificationMode, string>> }> = [
  { key: 'quotes', label: { buyer: 'Quotes and offers', vendor: 'Quotes and offers' }, hint: { buyer: 'New quotes and updates to them', vendor: 'New leads and answers to your quotes' }, whatsappHint: { vendor: 'New leads' } },
  { key: 'booking', label: { buyer: 'Booking and payments', vendor: 'Booking and payments' }, hint: { buyer: 'Visits, job progress and reviews', vendor: 'Visits, job progress and payouts' }, whatsappHint: { vendor: 'Visits, job progress and payments from buyers' } },
  { key: 'messages', label: { buyer: 'Messages from vendors', vendor: 'Messages from buyers' }, hint: { buyer: 'Replies in your chats', vendor: 'Replies in your chats' } },
  { key: 'reminders', label: { buyer: 'Reminders', vendor: 'Reminders' }, hint: { buyer: 'Nudges about open requests', vendor: 'Open leads and upcoming visits' }, whatsappHint: { vendor: 'Upcoming visits' } },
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

const testResultSchema = z.object({
  /** One entry per registration tried: its row id and what happened. Absent from older answers. */
  devices: z.array(z.object({ id: z.string(), outcome: z.enum(['sent', 'failed', 'removed']) })).optional(),
  ok: z.boolean(),
  reason: z.enum(['sent', 'push_off', 'no_subscription', 'too_soon', 'hourly_limit', 'send_failed', 'not_signed_in', 'not_configured']),
  tried: z.number().int().nonnegative(),
  accepted: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  errorCodes: z.record(z.string(), z.number()),
  retryAfterSeconds: z.number().int().nullable(),
});
/** What the send-test-push function answers: real counts from the push service, never a guess. */
export type TestPushResult = z.infer<typeof testResultSchema>;

const NOT_SENT: TestPushResult = { ok: false, reason: 'send_failed', tried: 0, accepted: 0, failed: 0, removed: 0, errorCodes: {}, retryAfterSeconds: null };

/** Asks the server to send a real push to the signed-in person's own devices. An answer that cannot be read is a failure. */
export async function sendTestPush(client: AskAlertSupabase, mode: NotificationMode): Promise<TestPushResult> {
  try {
    const { data } = await remote(client).functions.invoke('send-test-push', { body: { mode } });
    const parsed = testResultSchema.safeParse(data);
    // "ok" is only believed when at least one send was accepted.
    return parsed.success ? { ...parsed.data, ok: parsed.data.ok && parsed.data.accepted > 0 } : NOT_SENT;
  } catch {
    return NOT_SENT;
  }
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** The words under the button. Says "Sent" only when at least one device accepted the push. */
export function testPushMessage(result: TestPushResult): { tone: 'ok' | 'problem'; text: string } {
  if (result.ok && result.accepted > 0) {
    const tail = result.failed + result.removed > 0 ? ` ${result.failed + result.removed} could not be reached.` : '';
    return { tone: 'ok', text: `Sent to ${result.accepted} of ${result.tried} ${plural(result.tried, 'device', 'devices')}.${tail}` };
  }
  switch (result.reason) {
    case 'push_off':
      return { tone: 'problem', text: 'Push is switched off in your settings. Turn it on above, then send the test again.' };
    case 'no_subscription':
      return { tone: 'problem', text: 'No device is subscribed for push yet. Turn on push on this device, then send the test again.' };
    case 'too_soon':
      return { tone: 'problem', text: `Please wait ${result.retryAfterSeconds ?? 30} seconds before sending another test.` };
    case 'hourly_limit': {
      const minutes = Math.max(1, Math.ceil((result.retryAfterSeconds ?? 3600) / 60));
      return { tone: 'problem', text: `You have sent 10 tests this hour. Try again in ${minutes} ${plural(minutes, 'minute', 'minutes')}.` };
    }
    case 'not_signed_in':
      return { tone: 'problem', text: 'Sign in again, then send the test.' };
    default: {
      const codes = Object.keys(result.errorCodes);
      const detail = codes.length > 0 ? ` (code ${codes.join(', ')})` : '';
      return { tone: 'problem', text: `The push service did not accept the test${detail}. Try turning push off and on for this device, then send it again.` };
    }
  }
}

export type DeviceSubscription = 'checking' | 'subscribed' | 'not_subscribed';

/** Is this device's own subscription one of the person's saved ones? No endpoint is kept or shown. */
export function deviceSubscriptionStatus(currentEndpoint: string | null, savedEndpoints: readonly string[]): DeviceSubscription {
  return currentEndpoint !== null && savedEndpoints.includes(currentEndpoint) ? 'subscribed' : 'not_subscribed';
}

/** Compares this browser's push subscription with the person's saved ones. Nothing is stored or logged. */
export async function loadDeviceSubscription(client: AskAlertSupabase): Promise<DeviceSubscription> {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return 'not_subscribed';
    const registration = await navigator.serviceWorker.getRegistration();
    const current = (await registration?.pushManager.getSubscription())?.endpoint ?? null;
    if (current === null) return 'not_subscribed';
    const { data, error } = await remote(client).from('push_subscriptions').select('endpoint');
    if (error || !Array.isArray(data)) return 'not_subscribed';
    return deviceSubscriptionStatus(current, (data as Array<{ endpoint?: unknown }>).flatMap((row) => (typeof row.endpoint === 'string' ? [row.endpoint] : [])));
  } catch {
    return 'not_subscribed';
  }
}

export const settingsPath = (mode: NotificationMode): string =>
  mode === 'vendor' ? '/vendor/notifications/settings/' : '/app/notifications/settings/';

const unsubscribeResultSchema = z.object({ ok: z.literal(true), mode: z.enum(['buyer', 'vendor']), group: z.enum(['quotes', 'booking', 'messages', 'reminders', 'offers', 'newsletter']) });
export type UnsubscribeOutcome =
  | { ok: true; mode: NotificationMode; group: PrefGroup | 'offers' | 'newsletter' }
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
