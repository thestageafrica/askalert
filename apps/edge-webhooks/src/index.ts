import { DedupeStore, defaultDedupe } from './dedupe';
import type { EdgeWebhookEnv } from './env';
import { requireSecret } from './env';
import { logError } from './log';
import { handleFlutterwavePost } from './flutterwave';
import { handlePaystackPost } from './paystack';
import { handleWhatsAppPost, handleWhatsAppVerify } from './whatsapp';
import {
  MAX_PAYMENT_BYTES,
  MAX_WHATSAPP_BYTES,
  RateLimiter,
  isJsonContentType,
  readBodyLimited,
} from '../../../supabase/functions/_shared/webhook-guard';

export type { EdgeWebhookEnv };

export type WorkerDeps = {
  dedupe?: DedupeStore;
  fetchImpl?: typeof fetch;
  limits?: WorkerLimits;
  /** Keeps a report going after the answer. */
  later?: (work: Promise<unknown>) => void;
};

/** Per address, per minute, in this isolate: a flood is slowed, and repeated bad signatures are cut off sooner. */
export type WorkerLimits = { all: RateLimiter; badSignature: RateLimiter };

export const workerLimits = (): WorkerLimits => ({ all: new RateLimiter(600), badSignature: new RateLimiter(20) });
const defaultLimits = workerLimits();

const plain = (status: number, message: string): Response => new Response(message, { status });

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Tells the security log that somebody sent a call with a wrong signature: the address and the provider, never the message. */
async function reportBadSignature(env: EdgeWebhookEnv, address: string, from: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!env.SUPABASE_FUNCTION_URL || !env.WEBHOOK_SHARED_SECRET) return;
  await fetchImpl(env.SUPABASE_FUNCTION_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-askalert-webhook-secret': env.WEBHOOK_SHARED_SECRET,
      ...(env.SUPABASE_ANON_KEY ? { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${env.SUPABASE_ANON_KEY}` } : {}),
    },
    body: JSON.stringify({ source: 'security', from, ip: address }),
  }).catch(() => undefined);
}

export async function handleRequest(
  request: Request,
  env: EdgeWebhookEnv,
  deps: WorkerDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const dedupe = deps.dedupe ?? defaultDedupe;

  if (request.method === 'GET' && (path === '/health' || path === '/')) {
    return json({
      ok: true,
      service: env.SERVICE_NAME ?? 'askalert-edge-webhooks',
    });
  }

  const limits = deps.limits ?? defaultLimits;
  const webhookPost =
    request.method === 'POST' && (path === '/whatsapp' || path === '/paystack' || path === '/flutterwave');
  const address = request.headers.get('cf-connecting-ip') ?? 'unknown';
  let bytes: Uint8Array = new Uint8Array(0);
  if (webhookPost) {
    if (!limits.all.take(address) || limits.badSignature.blocked(address)) return plain(429, 'Too Many Requests');
    if (!isJsonContentType(request.headers.get('content-type'))) return plain(415, 'Unsupported Media Type');
    const read = await readBodyLimited(request, path === '/whatsapp' ? MAX_WHATSAPP_BYTES : MAX_PAYMENT_BYTES);
    if (!read) return plain(413, 'Payload Too Large');
    bytes = read;
  }
  const rawBody = new TextDecoder().decode(bytes);
  const counted = async (answer: Promise<Response>): Promise<Response> => {
    const response = await answer;
    if (response.status === 401) {
      limits.badSignature.take(address);
      const report = reportBadSignature(env, address, path.slice(1), deps.fetchImpl);
      if (deps.later) deps.later(report);
      else await report;
    }
    return response;
  };

  try {
    if (path === '/whatsapp' && request.method === 'GET') {
      const verifyToken = requireSecret(env.WHATSAPP_VERIFY_TOKEN, 'WHATSAPP_VERIFY_TOKEN');
      return await handleWhatsAppVerify(url, verifyToken);
    }

    if (path === '/whatsapp' && request.method === 'POST') {
      const forwardRaw = (env.WHATSAPP_FORWARD_STATUSES ?? 'failed').toLowerCase();
      const forwardStatuses =
        forwardRaw === 'delivered' || forwardRaw === 'all' ? forwardRaw : 'failed';
      return await counted(handleWhatsAppPost({
        rawBody,
        rawBytes: bytes,
        signatureHeader: request.headers.get('x-hub-signature-256'),
        appSecret: requireSecret(env.WHATSAPP_APP_SECRET, 'WHATSAPP_APP_SECRET'),
        sharedSecret: requireSecret(env.WEBHOOK_SHARED_SECRET, 'WEBHOOK_SHARED_SECRET'),
        supabaseFunctionUrl: requireSecret(
          env.SUPABASE_FUNCTION_URL,
          'SUPABASE_FUNCTION_URL',
        ),
        dedupe,
        forwardStatuses,
        fetchImpl: deps.fetchImpl,
      }));
    }

    if (path === '/paystack' && request.method === 'POST') {
      return await counted(handlePaystackPost({
        rawBody,
        signatureHeader: request.headers.get('x-paystack-signature'),
        paystackSecret: requireSecret(env.PAYSTACK_SECRET, 'PAYSTACK_SECRET'),
        sharedSecret: requireSecret(env.WEBHOOK_SHARED_SECRET, 'WEBHOOK_SHARED_SECRET'),
        supabaseFunctionUrl: requireSecret(
          env.SUPABASE_FUNCTION_URL,
          'SUPABASE_FUNCTION_URL',
        ),
        fetchImpl: deps.fetchImpl,
      }));
    }

    if (path === '/flutterwave' && request.method === 'POST') {
      return await counted(handleFlutterwavePost({
        rawBody,
        verifHashHeader: request.headers.get('verif-hash'),
        flutterwaveSecretHash: requireSecret(env.FLW_SECRET_HASH, 'FLW_SECRET_HASH'),
        sharedSecret: requireSecret(env.WEBHOOK_SHARED_SECRET, 'WEBHOOK_SHARED_SECRET'),
        supabaseFunctionUrl: requireSecret(
          env.SUPABASE_FUNCTION_URL,
          'SUPABASE_FUNCTION_URL',
        ),
        supabaseAnonKey: env.SUPABASE_ANON_KEY,
        fetchImpl: deps.fetchImpl,
      }));
    }
  } catch (error) {
    const code = error instanceof Error ? error.message : 'handler_error';
    logError('request_failed', { code: code.slice(0, 80) });
    return new Response('Internal Server Error', { status: 500 });
  }

  return new Response('Not Found', { status: 404 });
}

export default {
  async fetch(request: Request, env: EdgeWebhookEnv, ctx?: { waitUntil: (work: Promise<unknown>) => void }): Promise<Response> {
    return handleRequest(request, env, ctx ? { later: (work) => ctx.waitUntil(work) } : {});
  },
};
