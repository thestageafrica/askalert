/**
 * The one gate every push passes: the buyer drain's milestones and the allowlisted events of push-events.ts, in either mode.
 *
 * In order, a push is stopped by:
 *   1. the person's own switches: the Push master and the event's group (a locked event is never stopped here)  -> pref_off
 *   2. it waited more than 12 hours (a held push released too late; the in-app notice stays)                    -> expired
 *   3. the super admin's push_events_enabled switch being off (only locked events still go)                      -> push_events_off
 *   4. the event's throttle (at most one push per person and event key in its window)                           -> throttled
 *   5. quiet hours: the admin's quiet_hours_push switch, the person's own hours, and the event's exemption         -> held (queued, reason quiet_hours)
 *   6. no notice to send                                                                                         -> no_notification
 *   7. push not configured on the server                                                                         -> push_not_configured
 * then send-push is called. Its answer is read by classifyPushResponse: sent, or skipped with no_subscription (the account has no
 * device), subscription_removed (the push service answered 404 or 410), pref_off, or retried, or a server fault.
 *
 * Pure: every fact is passed in, so the buyer drain and the event drain share the same decisions and a unit test covers them.
 * Nothing here logs, and nothing holds message text: a delivery row has a status, a reason, an event key and counts only.
 */

/** A held push that is older than this when it is released is skipped as expired. */
export const PUSH_MAX_AGE_MINUTES = 12 * 60;

export type PushSkipReason =
  | 'pref_off'
  | 'expired'
  | 'push_events_off'
  | 'throttled'
  | 'no_notification'
  | 'push_not_configured'
  | 'no_subscription'
  | 'subscription_removed';

/** Skip reasons for which the push was never tried. The event table records these with status not_attempted. */
export const NOT_ATTEMPTED_REASONS: ReadonlySet<string> = new Set(['push_events_off', 'push_not_configured', 'no_notification']);

export type PushGateInput = {
  /** The person's own switches allow this push (the Push master and the event's group). */
  prefAllowed: boolean;
  /** A locked event: payment due, account and security notices. Never stopped by the kill switch. */
  locked: boolean;
  /** The super admin's push_events_enabled switch. */
  eventsEnabled: boolean;
  /** Minutes since the notice was queued; null when not known. */
  ageMinutes: number | null;
  /** Another push of this event key went to this person inside its throttle window. */
  throttled: boolean;
  /** Quiet hours would hold it now (the admin switch, the person's hours and the event's exemption already applied). */
  quietHeld: boolean;
  /** Minutes until the person's quiet hours end, for the hold. */
  minutesUntilQuietEnd: number;
  hasNotification: boolean;
  configured: boolean;
};

export type PushGateDecision =
  | { action: 'send' }
  | { action: 'skip'; reason: PushSkipReason }
  | { action: 'hold'; reason: 'quiet_hours'; minutes: number };

export function decidePush(input: PushGateInput): PushGateDecision {
  if (!input.prefAllowed) return { action: 'skip', reason: 'pref_off' };
  if (input.ageMinutes !== null && input.ageMinutes > PUSH_MAX_AGE_MINUTES) return { action: 'skip', reason: 'expired' };
  if (!input.eventsEnabled && !input.locked) return { action: 'skip', reason: 'push_events_off' };
  if (input.throttled) return { action: 'skip', reason: 'throttled' };
  if (input.quietHeld) return { action: 'hold', reason: 'quiet_hours', minutes: input.minutesUntilQuietEnd };
  if (!input.hasNotification) return { action: 'skip', reason: 'no_notification' };
  if (!input.configured) return { action: 'skip', reason: 'push_not_configured' };
  return { action: 'send' };
}

/** Minutes between a timestamp and now. Null when the timestamp is missing or not a date. */
export function ageInMinutes(createdAt: unknown, nowMs: number = Date.now()): number | null {
  if (typeof createdAt !== 'string') return null;
  const t = Date.parse(createdAt);
  return Number.isNaN(t) ? null : Math.max(0, (nowMs - t) / 60_000);
}

/**
 * What the send-push function's answer means for a queued notice. Pure, so it can be tested without a network.
 * The code in `error` is one of send-push's own lowercase codes (or the gateway's); nothing else from the body is kept.
 */
export type PushOutcome =
  | { kind: 'sent' }
  | { kind: 'skip'; reason: 'no_subscription' | 'subscription_removed' | 'pref_off' | 'no_notification' }
  | { kind: 'retry'; reason: 'push_delivery_failed' }
  | { kind: 'server_error'; reason: 'push_failed'; code: string };

function safeCode(value: unknown, fallback: string): string {
  const text = typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9_]/g, '') : '';
  return text.slice(0, 60) || fallback;
}

export function classifyPushResponse(status: number, body: unknown): PushOutcome {
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  if (status >= 200 && status < 300) {
    const sent = Number(obj.sent ?? 0);
    const failed = Number(obj.failed ?? 0);
    const count = Number(obj.subscriptionCount ?? 0);
    if (sent > 0) return { kind: 'sent' };
    // Four different causes, four different reasons:
    //   the person's own switch is off (send-push says so by name)            -> pref_off
    //   the account has no device at all                                      -> no_subscription
    //   every device was just removed because the push service said 404/410  -> subscription_removed
    //   a device exists and the push service failed                           -> retried
    if (obj.skipped === 'pref_off') return { kind: 'skip', reason: 'pref_off' };
    if (count === 0) return { kind: 'skip', reason: 'no_subscription' };
    if (failed === 0) return { kind: 'skip', reason: Number(obj.removed ?? 0) > 0 ? 'subscription_removed' : 'no_subscription' };
    return { kind: 'retry', reason: 'push_delivery_failed' };
  }
  const code = safeCode(obj.error ?? obj.code, `http_${status}`);
  if (status === 404 && code === 'notification_not_found') return { kind: 'skip', reason: 'no_notification' };
  return { kind: 'server_error', reason: 'push_failed', code };
}

/** The counts send-push reports, kept on an event delivery row. Numbers only. */
export function pushCounts(body: unknown): { sent: number; failed: number; removed: number } {
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const n = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : 0);
  return { sent: n(obj.sent), failed: n(obj.failed), removed: n(obj.removed) };
}

export type SendPushEnv = { supabaseUrl: string; cronSecret: string; serviceKey: string };

/** One call to send-push for a notice. `pushKey` tells send-push to use the allowlisted text for the event. */
export async function callSendPush(
  env: SendPushEnv,
  notificationId: string,
  pushKey: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: number; body: unknown }> {
  const res = await fetchImpl(`${env.supabaseUrl}/functions/v1/send-push`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-askalert-cron-secret': env.cronSecret,
      // The Supabase gateway rejects a call with no Authorization header when the function verifies JWTs. send-push
      // reads the cron secret first, so this header only gets the call through the gateway.
      ...(env.serviceKey ? { authorization: `Bearer ${env.serviceKey}` } : {}),
    },
    body: JSON.stringify(pushKey ? { notificationId, pushKey } : { notificationId }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
