/**
 * The ingest-webhook request: check the shared secret, the content type and the size, dedupe by event id, queue one
 * job. No business logic. The database and the clock are passed in, so it runs against stubs. Never logs the body.
 */
import { MAX_INGEST_BYTES, RateLimiter, isJsonContentType, readBodyLimited, secretsMatch, webhookEventIds } from './webhook-guard.ts';

type DbError = { code?: string } | null;

export type IngestClient = {
  from(table: 'webhook_events'): {
    insert(row: Record<string, unknown>): PromiseLike<{ error: DbError }>;
    delete(): { in(column: 'id', ids: string[]): PromiseLike<unknown> };
  };
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: DbError }>;
};

export type IngestLimits = { badSecret: RateLimiter; accepted: RateLimiter };

/** A few wrong secrets a minute from one address; far more real events than we expect in total. */
export const ingestLimits = (): IngestLimits => ({ badSecret: new RateLimiter(20), accepted: new RateLimiter(1_200) });

export type IngestDeps = {
  sharedSecret: string;
  /** Null when the function is not configured. */
  client: IngestClient | null;
  limits: IngestLimits;
  /** Wakes the job processor; never awaited by the answer. */
  kick: (jobId: unknown) => void;
};

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers':
    'authorization, x-client-info, apikey, content-type, x-askalert-webhook-secret, x-askalert-webhook-source',
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, 'content-type': 'application/json' },
  });
}

export async function handleIngest(request: Request, deps: IngestDeps): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }
  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  if (!(await secretsMatch(request.headers.get('x-askalert-webhook-secret'), deps.sharedSecret))) {
    const address = (request.headers.get('x-forwarded-for') ?? '').split(',')[0]!.trim() || 'unknown';
    if (!deps.limits.badSecret.take(address)) return json({ error: 'rate_limited' }, 429);
    if (deps.client) await deps.client.rpc('security_note', { p_kind: 'bad_webhook', p_ip: address === 'unknown' ? '' : address, p_details: { from: 'ingest' } });
    return json({ error: 'invalid_shared_secret' }, 401);
  }
  if (!deps.limits.accepted.take('all')) return json({ error: 'rate_limited' }, 429);
  if (!isJsonContentType(request.headers.get('content-type'))) {
    return json({ error: 'unsupported_content_type' }, 415);
  }
  const bytes = await readBodyLimited(request, MAX_INGEST_BYTES);
  if (!bytes) return json({ error: 'payload_too_large' }, 413);

  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not_an_object');
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  const source = String(body.source ?? '');
  // The Worker tells us about calls with a wrong signature. Only who and which provider, never what was sent.
  if (source === 'security') {
    if (deps.client) await deps.client.rpc('security_note', { p_kind: 'bad_webhook', p_ip: String(body.ip ?? '').slice(0, 64), p_details: { from: String(body.from ?? '').slice(0, 20) } });
    return json({ ok: true });
  }
  if (source !== 'whatsapp' && source !== 'paystack' && source !== 'flutterwave') {
    return json({ error: 'invalid_source' }, 400);
  }

  const client = deps.client;
  if (!client) return json({ error: 'server_misconfigured' }, 500);

  const eventIds = await webhookEventIds(body);
  let inserted = 0;
  let duplicates = 0;
  const insertedIds: string[] = [];
  // Nothing is queued yet, so forget the ids: left in place, the provider's retry would look like a duplicate and be lost.
  const forget = async (code: string): Promise<void> => {
    if (insertedIds.length > 0) await client.from('webhook_events').delete().in('id', insertedIds);
    await client.rpc('ops_raise_job_alert', { p_queue: `webhook_${source}`, p_code: code });
  };

  const kept = Array.isArray(body.kept) ? body.kept : null;
  const payload = body.payload ?? body;

  for (const id of eventIds) {
    const { error } = await client.from('webhook_events').insert({ id, source, payload, kept });
    if (error) {
      if (error.code === '23505') {
        duplicates += 1;
        continue;
      }
      await forget('dedupe_insert_failed');
      return json({ error: 'dedupe_insert_failed', code: error.code }, 502);
    }
    inserted += 1;
    insertedIds.push(id);
  }

  if (inserted === 0) {
    return json({ ok: true, enqueued: false, duplicates, inserted: 0 });
  }

  const { data: msgId, error: enqueueError } = await client.rpc('enqueue_job', {
    p_payload: {
      type: 'webhook_event',
      source,
      eventIds,
      event: body.event ?? null,
      payload,
      enqueuedAt: new Date().toISOString(),
    },
  });

  if (enqueueError) {
    await forget('enqueue_failed');
    return json({ error: 'enqueue_failed', code: enqueueError.code }, 502);
  }

  deps.kick(msgId);

  return json({ ok: true, enqueued: true, jobId: msgId, inserted, duplicates });
}
