/**
 * The one place that talks to Anthropic. Dependency-free (fetch only) so it runs in the Edge
 * Functions and in tests. It sets a timeout, retries rate-limit, overloaded and server errors with
 * jittered backoff that honours retry-after, and never puts the key, a prompt or a reply in an error.
 */
export type ClaudeErrorCode = 'no_key' | 'auth' | 'bad_request' | 'rate_limited' | 'overloaded' | 'timeout' | 'network' | 'server' | 'error';

export class ClaudeError extends Error {
  readonly code: ClaudeErrorCode;
  readonly status: number;
  /** From the retry-after header, when the provider sent one. */
  retryAfterMs?: number;
  /** The API's own error type and message (they describe the request, hold no key or user data). Truncated. For preflight output only. */
  detail?: { type: string; message: string };
  constructor(code: ClaudeErrorCode, status = 0) {
    super(`claude_${code}`); // a code only: never the response body, the prompt or the key
    this.name = 'ClaudeError';
    this.code = code;
    this.status = status;
  }
}

export type ClaudeMessage = { role: 'user' | 'assistant'; content: string };
export type ClaudeUsage = { input: number; output: number; cached: number };
export type ClaudeCompletion = { text: string; usage: ClaudeUsage; model: string; latencyMs: number; attempts: number };

import { buildMessagesRequest, RequestBuildError, type Effort } from './request';
import type { JsonSchema } from './schema';

export type ClaudeCallInput = {
  model: string;
  /** `stable` is cached between calls (rules, catalog); `dynamic` changes every call. */
  system: { stable: string; dynamic?: string };
  messages: ClaudeMessage[];
  maxTokens: number;
  /** Ignored for current models, which reject non-default sampling. Older models only. */
  temperature?: number;
  /** Thinking depth for current models. Default 'low' (short replies). */
  effort?: Effort;
  /** Asks for JSON through structured outputs (never prefill). */
  schema?: JsonSchema;
};

export type ClaudeClientOptions = {
  apiKey: string | undefined;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
  maxRetries?: number;
  timeoutMs?: number;
  /** Called before each retry with the error that caused it. Codes only. */
  onRetry?: (e: ClaudeError, attempt: number) => void;
  baseDelayMs?: number;
  maxDelayMs?: number;
};

const RETRYABLE: ReadonlySet<ClaudeErrorCode> = new Set(['rate_limited', 'overloaded', 'timeout', 'network', 'server', 'error']);

function classify(status: number): ClaudeErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limited';
  if (status === 529) return 'overloaded';
  if (status >= 500) return 'server';
  return 'bad_request';
}

export function createClaudeClient(opts: ClaudeClientOptions) {
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = opts.random ?? Math.random;
  const now = opts.now ?? Date.now;
  const maxRetries = opts.maxRetries ?? 3;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const base = opts.baseDelayMs ?? 500;
  const cap = opts.maxDelayMs ?? 8_000;

  async function once(input: ClaudeCallInput): Promise<{ completion: Omit<ClaudeCompletion, 'attempts' | 'latencyMs'> }> {
    const key = opts.apiKey?.trim();
    if (!key) throw new ClaudeError('no_key');
    let res: Response;
    let payload: string;
    try {
      payload = JSON.stringify(buildMessagesRequest(input));
    } catch (err) {
      if (err instanceof RequestBuildError) throw new ClaudeError('bad_request');
      throw err;
    }
    try {
      res = await doFetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: payload,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      throw new ClaudeError(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network');
    }
    if (!res.ok) {
      const e = new ClaudeError(classify(res.status), res.status);
      const errBody = (await res.json().catch(() => null)) as { error?: { type?: unknown; message?: unknown } } | null;
      if (errBody?.error) {
        e.detail = {
          type: String(errBody.error.type ?? '').slice(0, 60),
          message: String(errBody.error.message ?? '').slice(0, 300),
        };
      }
      const header = res.headers.get('retry-after');
      const seconds = header ? Number(header) : Number.NaN;
      e.retryAfterMs = Number.isFinite(seconds) ? Math.min(seconds, 30) * 1000 : undefined;
      throw e;
    }
    const body = (await res.json().catch(() => null)) as {
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
      model?: string;
    } | null;
    if (!body) throw new ClaudeError('server', res.status);
    const text = (body.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n').trim();
    const u = body.usage ?? {};
    const cached = u.cache_read_input_tokens ?? 0;
    return {
      completion: {
        text,
        model: body.model ?? input.model,
        usage: { input: (u.input_tokens ?? 0) + cached + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens ?? 0, cached },
      },
    };
  }

  return {
    async complete(input: ClaudeCallInput): Promise<ClaudeCompletion> {
      const started = now();
      let attempt = 0;
      for (;;) {
        attempt += 1;
        try {
          const { completion } = await once(input);
          return { ...completion, latencyMs: now() - started, attempts: attempt };
        } catch (err) {
          const e = err instanceof ClaudeError ? err : new ClaudeError('error');
          if (!RETRYABLE.has(e.code) || attempt > maxRetries) throw e;
          const hinted = e.retryAfterMs;
          const backoff = Math.min(cap, base * 2 ** (attempt - 1)) * (0.5 + random() * 0.5);
          opts.onRetry?.(e, attempt);
          await sleep(hinted ?? backoff);
        }
      }
    },
  };
}

export type ClaudeClient = ReturnType<typeof createClaudeClient>;
