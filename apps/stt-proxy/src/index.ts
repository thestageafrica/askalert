import {
  bearerMatches,
  isAllowedMime,
  jsonResponse,
  normalizeMime,
  readBearer,
  type SttProviderName,
} from './contract';
import { assessQuality, exceedsDurationBySize, isSilenceText } from './quality';
import {
  providerName,
  transcribeDeepgram,
  transcribeOpenAi,
  transcribeWorkersAi,
  type AiBinding,
  type ProviderTranscript,
} from './providers';

export interface SttUsageKv {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface SttEnv {
  AI?: AiBinding;
  ASKALERT_STT_KEY?: string;
  STT_PROVIDER?: string;
  STT_MAX_BYTES?: string;
  STT_MAX_SECONDS?: string;
  STT_MIN_BYTES?: string;
  STT_DAILY_SECONDS?: string;
  STT_RATE_PER_MINUTE?: string;
  STT_LANGUAGE_HINTS?: string;
  OPENAI_API_KEY?: string;
  DEEPGRAM_API_KEY?: string;
  STT_USAGE?: SttUsageKv;
}

type Limits = {
  windowStart: number;
  count: number;
  day: string;
  seconds: number;
};

const memoryLimits = new Map<string, Limits>();

export function resetSttLimitsForTests(): void {
  memoryLimits.clear();
}

function intEnv(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

function languageHints(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function dayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function logSafe(fields: {
  request_id: string;
  duration_seconds: number | null;
  provider: string;
  status: number;
  error_code?: string;
}): void {
  console.log(JSON.stringify(fields));
}

async function takeRateSlot(
  env: SttEnv,
  callerHash: string,
  now: Date,
  ratePerMinute: number,
): Promise<boolean> {
  const minute = Math.floor(now.getTime() / 60_000);
  const key = `rate:${callerHash}:${minute}`;
  if (env.STT_USAGE) {
    const current = Number((await env.STT_USAGE.get(key)) ?? '0');
    if (current >= ratePerMinute) return false;
    await env.STT_USAGE.put(key, String(current + 1), { expirationTtl: 120 });
    return true;
  }
  const bucket = memoryLimits.get(callerHash) ?? {
    windowStart: minute,
    count: 0,
    day: dayKey(now),
    seconds: 0,
  };
  if (bucket.windowStart !== minute) {
    bucket.windowStart = minute;
    bucket.count = 0;
  }
  if (bucket.count >= ratePerMinute) return false;
  bucket.count += 1;
  memoryLimits.set(callerHash, bucket);
  return true;
}

async function dailySeconds(env: SttEnv, callerHash: string, now: Date): Promise<number> {
  const day = dayKey(now);
  if (env.STT_USAGE) {
    const raw = await env.STT_USAGE.get(`day:${callerHash}:${day}`);
    return Number(raw ?? '0');
  }
  const bucket = memoryLimits.get(callerHash);
  if (!bucket || bucket.day !== day) return 0;
  return bucket.seconds;
}

async function addDailySeconds(
  env: SttEnv,
  callerHash: string,
  now: Date,
  seconds: number,
): Promise<void> {
  const day = dayKey(now);
  const added = Math.max(1, Math.ceil(seconds));
  if (env.STT_USAGE) {
    const current = Number((await env.STT_USAGE.get(`day:${callerHash}:${day}`)) ?? '0');
    await env.STT_USAGE.put(`day:${callerHash}:${day}`, String(current + added), {
      expirationTtl: 60 * 60 * 48,
    });
    return;
  }
  const bucket = memoryLimits.get(callerHash) ?? {
    windowStart: Math.floor(now.getTime() / 60_000),
    count: 0,
    day,
    seconds: 0,
  };
  if (bucket.day !== day) {
    bucket.day = day;
    bucket.seconds = 0;
  }
  bucket.seconds += added;
  memoryLimits.set(callerHash, bucket);
}

async function runProvider(
  env: SttEnv,
  provider: SttProviderName,
  bytes: Uint8Array,
  mimeType: string,
  language: string | undefined,
  fetchImpl: typeof fetch,
): Promise<ProviderTranscript> {
  if (provider === 'openai') {
    const apiKey = env.OPENAI_API_KEY ?? '';
    if (!apiKey) throw new Error('misconfigured');
    return transcribeOpenAi({ apiKey, bytes, mimeType, language, fetchImpl });
  }
  if (provider === 'deepgram') {
    const apiKey = env.DEEPGRAM_API_KEY ?? '';
    if (!apiKey) throw new Error('misconfigured');
    return transcribeDeepgram({ apiKey, bytes, mimeType, language, fetchImpl });
  }
  if (!env.AI) throw new Error('misconfigured');
  return transcribeWorkersAi({ ai: env.AI, bytes, language });
}

export async function handleSttRequest(
  request: Request,
  env: SttEnv,
  fetchImpl: typeof fetch = fetch,
  now = new Date(),
): Promise<Response> {
  const requestId = crypto.randomUUID();
  const url = new URL(request.url);
  const provider = providerName(env.STT_PROVIDER);

  if (request.method === 'GET' && url.pathname === '/health') {
    return new Response(JSON.stringify({ ok: true, version: 1 }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  }

  if (request.method === 'OPTIONS') {
    logSafe({ request_id: requestId, duration_seconds: null, provider, status: 405, error_code: 'method_not_allowed' });
    return jsonResponse({ error_code: 'method_not_allowed' }, 405);
  }

  if (request.method !== 'POST' || (url.pathname !== '/' && url.pathname !== '')) {
    logSafe({ request_id: requestId, duration_seconds: null, provider, status: 404, error_code: 'not_found' });
    return jsonResponse({ error_code: 'not_found' }, 404);
  }

  const expected = env.ASKALERT_STT_KEY ?? '';
  const presented = readBearer(request.headers.get('authorization'));
  if (!bearerMatches(presented, expected)) {
    logSafe({ request_id: requestId, duration_seconds: null, provider, status: 401, error_code: 'unauthorized' });
    return jsonResponse({ error_code: 'unauthorized' }, 401);
  }

  const mime = normalizeMime(request.headers.get('content-type'));
  if (!isAllowedMime(mime)) {
    logSafe({ request_id: requestId, duration_seconds: null, provider, status: 415, error_code: 'unsupported_type' });
    return jsonResponse({ error_code: 'unsupported_type' }, 415);
  }

  const maxBytes = intEnv(env.STT_MAX_BYTES, 5 * 1024 * 1024);
  const minBytes = intEnv(env.STT_MIN_BYTES, 800);
  const maxSeconds = intEnv(env.STT_MAX_SECONDS, 120);
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    logSafe({ request_id: requestId, duration_seconds: null, provider, status: 413, error_code: 'too_long' });
    return jsonResponse({ error_code: 'too_long' }, 413);
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > maxBytes || exceedsDurationBySize(bytes.byteLength, maxSeconds)) {
    logSafe({ request_id: requestId, duration_seconds: null, provider, status: 413, error_code: 'too_long' });
    return jsonResponse({ error_code: 'too_long' }, 413);
  }
  if (bytes.byteLength < minBytes) {
    logSafe({ request_id: requestId, duration_seconds: null, provider, status: 400, error_code: 'too_short' });
    return jsonResponse({ error_code: 'too_short' }, 400);
  }

  const callerHash = await tokenHash(presented);
  const ratePerMinute = intEnv(env.STT_RATE_PER_MINUTE, 30);
  const allowed = await takeRateSlot(env, callerHash, now, ratePerMinute);
  if (!allowed) {
    logSafe({ request_id: requestId, duration_seconds: null, provider, status: 429, error_code: 'rate_limited' });
    return jsonResponse({ error_code: 'rate_limited' }, 429);
  }

  const dailyCap = intEnv(env.STT_DAILY_SECONDS, 12_000);
  const used = await dailySeconds(env, callerHash, now);
  if (used >= dailyCap) {
    logSafe({ request_id: requestId, duration_seconds: null, provider, status: 429, error_code: 'daily_cap' });
    return jsonResponse({ error_code: 'daily_cap' }, 429);
  }

  const hints = languageHints(env.STT_LANGUAGE_HINTS);
  const language = hints.length === 1 ? hints[0] : undefined;

  let spoken: ProviderTranscript;
  try {
    spoken = await runProvider(env, provider, bytes, mime, language, fetchImpl);
  } catch (error) {
    const code = error instanceof Error && error.message === 'misconfigured' ? 'misconfigured' : 'upstream';
    const status = code === 'misconfigured' ? 500 : 502;
    logSafe({ request_id: requestId, duration_seconds: null, provider, status, error_code: code });
    return jsonResponse({ error_code: code }, status);
  }

  const duration = spoken.durationSeconds ?? 0;
  if (duration > maxSeconds) {
    logSafe({ request_id: requestId, duration_seconds: duration, provider, status: 413, error_code: 'too_long' });
    return jsonResponse({ error_code: 'too_long' }, 413);
  }
  if (isSilenceText(spoken.text)) {
    logSafe({ request_id: requestId, duration_seconds: duration, provider, status: 422, error_code: 'silence' });
    return jsonResponse({ error_code: 'silence' }, 422);
  }

  let quality = assessQuality(spoken.text, duration);
  const detected = spoken.language?.toLowerCase() ?? null;
  if (hints.length > 1 && detected && !hints.includes(detected)) {
    quality = 'low';
  }

  await addDailySeconds(env, callerHash, now, duration > 0 ? duration : 1);
  logSafe({
    request_id: requestId,
    duration_seconds: duration,
    provider,
    status: 200,
  });

  return new Response(
    JSON.stringify({
      version: 1,
      text: spoken.text.slice(0, 4000),
      quality,
      confidence: null,
      language: detected,
      duration_seconds: Math.round(duration * 10) / 10,
      provider,
    }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    },
  );
}

export default {
  async fetch(request: Request, env: SttEnv): Promise<Response> {
    return handleSttRequest(request, env);
  },
};
