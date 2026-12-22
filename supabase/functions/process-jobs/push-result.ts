/**
 * What the send-push function's answer means for a queued buyer notice. Pure, so it can be tested without a network.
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
