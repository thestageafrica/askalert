/**
 * Checks shared by apps/edge-webhooks and the ingest-webhook function. Standard Web APIs only, so it runs in the
 * Worker, in Deno and in Node. Nothing here logs: a webhook body is never written anywhere by these helpers.
 */

/** Meta documents payloads of up to 3 MB. */
export const MAX_WHATSAPP_BYTES = 3 * 1024 * 1024;
/** Payment events are a few KB. */
export const MAX_PAYMENT_BYTES = 256 * 1024;
/** What the Worker forwards: a provider body plus a small envelope. */
export const MAX_INGEST_BYTES = MAX_WHATSAPP_BYTES + 512 * 1024;

export function isJsonContentType(value: string | null): boolean {
  return /^application\/json\s*(;.*)?$/i.test((value ?? '').trim());
}

/** The body as bytes, or null when it is larger than `max`. Stops reading as soon as the limit is passed. */
export async function readBodyLimited(request: Request, max: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

/** Compares two secrets in time that does not depend on where, or whether, their lengths differ. */
export async function secretsMatch(provided: string | null | undefined, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(provided ?? ''), sha256(expected)]);
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) mismatch |= a[i]! ^ b[i]!;
  return mismatch === 0 && Boolean(provided) && Boolean(expected);
}

/**
 * A fixed-window counter per key, held in this isolate only. It slows a flood; it is not a global quota.
 */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(limit: number, windowMs = 60_000, maxKeys = 5_000) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  private window(key: string, now: number) {
    let entry = this.windows.get(key);
    if (!entry || now - entry.start >= this.windowMs) {
      this.windows.delete(key);
      if (this.windows.size >= this.maxKeys) this.windows.delete(this.windows.keys().next().value!);
      entry = { start: now, count: 0 };
      this.windows.set(key, entry);
    }
    return entry;
  }

  /** Counts one request. False when the key is over its limit for this window. */
  take(key: string, now = Date.now()): boolean {
    const entry = this.window(key, now);
    entry.count += 1;
    return entry.count <= this.limit;
  }

  /** True when the key has already used up its limit. Counts nothing. */
  blocked(key: string, now = Date.now()): boolean {
    return this.window(key, now).count >= this.limit;
  }
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** The name we give a refund message that arrived without one. process-jobs treats every `refund.` name alike. */
export const UNNAMED_REFUND_EVENT = 'refund.unnamed';

/** A Flutterwave body with no event name that carries refund fields and a numeric refund id. */
export function isUnnamedRefund(payload: unknown): boolean {
  const root = record(payload);
  if (typeof root.event === 'string' && root.event !== '') return false;
  const data = root.data && typeof root.data === 'object' ? record(root.data) : root;
  if (!/^\d{1,15}$/.test(String(data.id ?? ''))) return false;
  const type = String(root['event.type'] ?? data['event.type'] ?? '');
  return /refund/i.test(type) || 'AmountRefunded' in data || 'amount_refunded' in data || 'refund_id' in data;
}

/**
 * The idempotency ids for one forwarded envelope. The same message always gives the same ids, and two different
 * messages never share one: a payment event is named by its event, id and status, and by a digest of the whole
 * body when it has no id.
 */
export async function webhookEventIds(body: Record<string, unknown>): Promise<string[]> {
  const source = String(body.source ?? 'unknown');
  const kept = Array.isArray(body.kept) ? body.kept : [];
  if (source === 'whatsapp' && Array.isArray(body.kept)) {
    return kept
      .map((item) => record(item))
      .filter((item) => typeof item.id === 'string' && item.id !== '')
      // Meta's message or status id.
      .map((item) => `whatsapp:${item.id}`);
  }
  const payload = record(body.payload);
  const data = payload.data && typeof payload.data === 'object' ? record(payload.data) : payload;
  const event = typeof body.event === 'string' && body.event ? body.event : source;
  if (data.id != null && data.id !== '') {
    const status = String(data.status ?? '').toLowerCase().slice(0, 40);
    return [`${source}:${event}:${String(data.id)}${status ? `:${status}` : ''}`];
  }
  const digest = [...(await sha256(JSON.stringify(body.payload ?? body)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return [`${source}:${event}:sha256:${digest}`];
}
