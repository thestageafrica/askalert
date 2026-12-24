/**
 * The send loop of send-push, with the push service, the database and the clock passed in so it can be tested with a
 * simulated push service. Nothing here logs; it returns counts and numeric status codes only (never an endpoint or a key).
 *
 *   accepted  -> sent, the subscription's failure count is reset
 *   404 / 410 -> the push service says the subscription is gone: the row is deleted (counted as removed)
 *   any other error, or keys missing -> failed, and the subscription's failure count goes up
 */
export type PushSubscriptionRow = {
  id: string;
  endpoint: string;
  keys: unknown;
  failed_count: number | null;
};

export type DeliverDeps = {
  send: (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<unknown>;
  markSent: (id: string) => Promise<unknown>;
  removeGone: (id: string) => Promise<unknown>;
  markFailed: (id: string, failedCount: number) => Promise<unknown>;
};

export type DeliverResult = {
  sent: number;
  removed: number;
  failed: number;
  subscriptionCount: number;
  /** How many subscriptions ended with each code: an HTTP status ("410", "500"), "no_status" or "bad_keys". */
  errorCodes: Record<string, number>;
  /** What happened to each subscription, by row id. Never an endpoint. */
  devices: Array<{ id: string; outcome: 'sent' | 'failed' | 'removed' }>;
};

function statusOf(error: unknown): number | undefined {
  if (typeof error === 'object' && error && 'statusCode' in error) {
    const code = (error as { statusCode?: unknown }).statusCode;
    return typeof code === 'number' ? code : undefined;
  }
  return undefined;
}

export async function deliverToSubscriptions(
  subscriptions: readonly PushSubscriptionRow[],
  payload: string,
  deps: DeliverDeps,
): Promise<DeliverResult> {
  const result: DeliverResult = { sent: 0, removed: 0, failed: 0, subscriptionCount: subscriptions.length, errorCodes: {}, devices: [] };
  const count = (code: string) => {
    result.errorCodes[code] = (result.errorCodes[code] ?? 0) + 1;
  };

  for (const sub of subscriptions) {
    const keys = sub.keys as { p256dh?: string; auth?: string } | null;
    if (!keys?.p256dh || !keys?.auth) {
      result.failed += 1;
      result.devices.push({ id: sub.id, outcome: 'failed' });
      count('bad_keys');
      continue;
    }
    try {
      await deps.send({ endpoint: sub.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }, payload);
      result.sent += 1;
      result.devices.push({ id: sub.id, outcome: 'sent' });
      await deps.markSent(sub.id);
    } catch (error) {
      const status = statusOf(error);
      count(status === undefined ? 'no_status' : String(status));
      if (status === 404 || status === 410) {
        await deps.removeGone(sub.id);
        result.removed += 1;
        result.devices.push({ id: sub.id, outcome: 'removed' });
      } else {
        result.failed += 1;
        result.devices.push({ id: sub.id, outcome: 'failed' });
        await deps.markFailed(sub.id, (sub.failed_count ?? 0) + 1);
      }
    }
  }
  return result;
}
