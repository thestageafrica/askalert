/**
 * What the test-push button is told. Built only from the database's decision and send-push's real answer, so it can say
 * "ok" only when the push service accepted at least one send. Counts and error codes only: no endpoint, key, name or text.
 */
export type TestPushReason =
  | 'sent'
  | 'push_off'
  | 'no_subscription'
  | 'too_soon'
  | 'hourly_limit'
  | 'send_failed'
  | 'not_signed_in'
  | 'not_configured';

export type TestPushResult = {
  ok: boolean;
  reason: TestPushReason;
  /** Subscriptions tried / accepted by the push service / failed / found gone and removed. */
  tried: number;
  accepted: number;
  failed: number;
  removed: number;
  errorCodes: Record<string, number>;
  retryAfterSeconds: number | null;
  /** Present after a real send: each registration's row id and what happened to it. */
  devices?: Array<{ id: string; outcome: 'sent' | 'failed' | 'removed' }>;
};

const EMPTY: TestPushResult = { ok: false, reason: 'send_failed', tried: 0, accepted: 0, failed: 0, removed: 0, errorCodes: {}, retryAfterSeconds: null };

export const refusal = (reason: TestPushReason): TestPushResult => ({ ...EMPTY, reason });

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);

const SAFE_CODE = /^[a-z0-9_]{1,40}$/;
function codes(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (value && typeof value === 'object') {
    for (const [key, count] of Object.entries(value as Record<string, unknown>).slice(0, 10)) {
      if (SAFE_CODE.test(key)) out[key] = num(count);
    }
  }
  return out;
}

function devices(value: unknown): TestPushResult['devices'] {
  if (!Array.isArray(value)) return undefined;
  return value.slice(0, 50).flatMap((row) => {
    const { id, outcome } = (row ?? {}) as { id?: unknown; outcome?: unknown };
    return typeof id === 'string' && (outcome === 'sent' || outcome === 'failed' || outcome === 'removed') ? [{ id, outcome }] : [];
  });
}

/** The answer of notification_test_push_begin when it did not allow a send; null when it did. */
export function refusalFromBegin(begin: unknown): TestPushResult | null {
  const obj = begin && typeof begin === 'object' ? (begin as Record<string, unknown>) : {};
  if (obj.ok === true && typeof obj.notification_id === 'string') return null;
  const reason = obj.reason;
  if (reason === 'push_off' || reason === 'no_subscription') return refusal(reason);
  if (reason === 'too_soon' || reason === 'hourly_limit') {
    return { ...refusal(reason), retryAfterSeconds: Math.max(1, num(obj.retry_after_seconds)) };
  }
  return refusal('send_failed');
}

/** The answer of send-push (HTTP status and body) turned into the result. A thrown call is passed as status 0. */
export function resultFromSend(status: number, body: unknown): TestPushResult {
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  if (status < 200 || status >= 300) {
    const code = typeof obj.error === 'string' && SAFE_CODE.test(obj.error.toLowerCase()) ? obj.error.toLowerCase() : `http_${status}`;
    return { ...refusal('send_failed'), errorCodes: { [code]: 1 } };
  }
  const accepted = num(obj.sent);
  const tried = Math.max(num(obj.subscriptionCount), accepted);
  return {
    ok: accepted > 0,
    reason: accepted > 0 ? 'sent' : 'send_failed',
    tried,
    accepted,
    failed: num(obj.failed),
    removed: num(obj.removed),
    errorCodes: codes(obj.errorCodes),
    retryAfterSeconds: null,
    devices: devices(obj.devices),
  };
}
