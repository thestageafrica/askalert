import { ClaudeError, type ClaudeCallInput } from './client';
import { maskForClaude } from './mask';

/**
 * The one request used to check a key and a model: by claude-test-connection (admin Test connection) and by the
 * eval preflight. Both build it here, so they send the same thing through the same request builder.
 */
export function connectionTestInput(model: string): ClaudeCallInput {
  return {
    model,
    system: { stable: 'Connection check. Reply with the single word: ok.' },
    messages: [{ role: 'user', content: 'ping' }],
    maxTokens: 64,
  };
}

export type ConnectionFailure = {
  code: string;
  /** HTTP status, or 0 when the call never reached the API (no key, timeout, network, a request we refused to build). */
  status: number;
  /** The API's own error type, such as invalid_request_error or not_found_error. */
  apiType: string | null;
  /** The API's own message: at most 300 characters, phone-style numbers masked. Never the key, headers or our request text. */
  apiMessage: string | null;
};

export function describeConnectionFailure(err: unknown): ConnectionFailure {
  if (!(err instanceof ClaudeError)) return { code: 'error', status: 0, apiType: null, apiMessage: null };
  return {
    code: err.code,
    status: err.status,
    apiType: err.detail?.type ? err.detail.type.slice(0, 60) : null,
    apiMessage: err.detail?.message ? maskForClaude(err.detail.message).text.slice(0, 300) : null,
  };
}
