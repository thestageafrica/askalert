/**
 * Drains push_event_deliveries: the push of every allowlisted event outside the buyer drain (vendor events, and the buyer events
 * added in push-events.ts). Each row goes through the same shared gate as the buyer drain (_shared/push-gate.ts): the person's own
 * switches, the 12 hour limit, the admin kill switch, the throttle, quiet hours, then send-push. The row records a status, a reason,
 * the event key and counts. It never holds message text or a payload, and nothing here logs more than a code.
 */
import { isHeldByQuietHours } from './whatsapp-outbound-bundle.js';
import { loadGlobalSwitches } from '../_shared/global-switches.ts';
import { GROUP_KIND, pushEventByKey } from '../_shared/push-events.ts';
import { checkNotificationPref } from '../_shared/notification-prefs.ts';
import {
  NOT_ATTEMPTED_REASONS,
  ageInMinutes,
  callSendPush,
  classifyPushResponse,
  decidePush,
  pushCounts,
} from '../_shared/push-gate.ts';
import { raiseJobAlert } from './job-alert.ts';

// deno-lint-ignore no-explicit-any
type JobClient = any;
type SafeLog = (fields: Record<string, unknown>) => void;

type ClaimedPushEvent = {
  id: string;
  user_id: string;
  mode: 'buyer' | 'vendor';
  event_key: string;
  notification_id: string | null;
  attempt_count: number;
  created_at?: string;
  quiet_hours?: { startHour?: number; endHour?: number } | null;
  throttled?: boolean;
};

export type PushEventDrainResult = { claimed: number; sent: number; skipped: number; failed: number; held: number };

function minutesUntilHour(endHour: number): number {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Lagos' }));
  const end = new Date(now);
  end.setHours(endHour, 0, 0, 0);
  if (end <= now) end.setDate(end.getDate() + 1);
  return Math.max(15, Math.ceil((end.getTime() - now.getTime()) / 60_000));
}

async function finish(
  client: JobClient,
  id: string,
  status: 'sent' | 'failed' | 'skipped' | 'queued' | 'not_attempted',
  reason?: string,
  holdMinutes?: number | null,
  counts?: { sent: number; failed: number; removed: number },
): Promise<void> {
  await client.rpc('finish_push_event_delivery', {
    p_id: id,
    p_status: status,
    p_reason: reason ?? null,
    p_hold_minutes: holdMinutes ?? null,
    p_sent: counts?.sent ?? 0,
    p_failed: counts?.failed ?? 0,
    p_removed: counts?.removed ?? 0,
  });
}

export async function drainPushEvents(client: JobClient, log: SafeLog): Promise<PushEventDrainResult> {
  const result: PushEventDrainResult = { claimed: 0, sent: 0, skipped: 0, failed: 0, held: 0 };
  const claimed = await client.rpc('claim_push_event_deliveries', { p_limit: 20 });
  if (claimed.error) {
    log({ event: 'push_event_claim_failed', code: String(claimed.error.message ?? 'claim_failed').slice(0, 80) });
    await raiseJobAlert(client, 'push_events', 'claim_failed');
    return result;
  }
  const rows: ClaimedPushEvent[] = Array.isArray(claimed.data) ? claimed.data : [];
  result.claimed = rows.length;
  if (rows.length === 0) return result;

  const callRpc = async (fn: string, args: Record<string, unknown>): Promise<unknown> => {
    const { data, error } = await client.rpc(fn, args);
    return error ? null : data;
  };
  const switches = await loadGlobalSwitches(callRpc);
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const cronSecret = Deno.env.get('CRON_SHARED_SECRET') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  for (const row of rows) {
    try {
      const event = pushEventByKey(row.event_key);
      if (!event) {
        await finish(client, row.id, 'skipped', 'unknown_event');
        result.skipped += 1;
        continue;
      }
      const locked = event.group === 'locked';
      const pref = locked
        ? { allowed: true }
        : await checkNotificationPref(callRpc, { userId: row.user_id, mode: row.mode, channel: 'push', kind: GROUP_KIND[event.group as keyof typeof GROUP_KIND] });
      const decision = decidePush({
        prefAllowed: pref.allowed,
        locked,
        eventsEnabled: switches.pushEvents,
        ageMinutes: ageInMinutes(row.created_at),
        throttled: row.throttled === true,
        quietHeld: isHeldByQuietHours({
          channel: 'push',
          switches: switches.quiet,
          quietHours: row.quiet_hours ?? undefined,
          exempt: event.quietExempt,
        }),
        minutesUntilQuietEnd: minutesUntilHour(Number(row.quiet_hours?.endHour ?? 7)),
        hasNotification: Boolean(row.notification_id),
        configured: Boolean(supabaseUrl && cronSecret),
      });
      if (decision.action === 'hold') {
        await finish(client, row.id, 'queued', decision.reason, decision.minutes);
        result.held += 1;
        continue;
      }
      if (decision.action === 'skip') {
        await finish(client, row.id, NOT_ATTEMPTED_REASONS.has(decision.reason) ? 'not_attempted' : 'skipped', decision.reason);
        result.skipped += 1;
        continue;
      }
      const { status, body } = await callSendPush({ supabaseUrl, cronSecret, serviceKey }, row.notification_id as string, event.key);
      const outcome = classifyPushResponse(status, body);
      const counts = pushCounts(body);
      if (outcome.kind === 'sent') {
        await finish(client, row.id, 'sent', 'push_sent', null, counts);
        result.sent += 1;
      } else if (outcome.kind === 'skip') {
        await finish(client, row.id, 'skipped', outcome.reason, null, counts);
        result.skipped += 1;
      } else if (outcome.kind === 'retry') {
        await finish(client, row.id, 'failed', outcome.reason, null, counts);
        result.failed += 1;
      } else {
        log({ event: 'push_event_failed', status, code: outcome.code });
        await raiseJobAlert(client, 'push_events', outcome.code);
        await finish(client, row.id, 'failed', outcome.reason);
        result.failed += 1;
      }
    } catch (err) {
      const code = err instanceof Error ? err.message : 'push_event_error';
      log({ event: 'push_event_error', code: code.slice(0, 80) });
      await finish(client, row.id, 'failed', 'push_error');
      await raiseJobAlert(client, 'push_events', 'push_error');
      result.failed += 1;
    }
  }
  return result;
}
