import { ClaudeError, type ClaudeCallInput, type ClaudeCompletion } from '../../claude/client';
import { maskForClaude } from '../../claude/mask';
import { wrapUntrusted } from '../../claude/context';
import { scoreReply, summarise } from './checks';
import { hashPrompt } from './registry';
import { registryPrompts, systemPromptFor } from './prompts-under-test';
import type { LiveRunFile } from './report';
import type { CaseScore, EvalCase } from './types';

export type LiveClient = { complete: (input: ClaudeCallInput) => Promise<ClaudeCompletion> };
export type PriceUsdPerMtok = { in: number; out: number };

export type PreflightResult = {
  model: string;
  ok: boolean;
  errorType?: string;
  status?: number;
  /** The API's own error type and message: they describe the request, never the key or user data. */
  apiErrorType?: string;
  apiMessage?: string;
};

export class PreflightError extends Error {
  constructor(readonly results: PreflightResult[]) {
    super(
      'preflight failed:\n' +
        results
          .map((r) =>
            r.ok
              ? `  ${r.model}: ok`
              : `  ${r.model}: ${r.errorType}${r.status ? ` (HTTP ${r.status})` : ''}${r.apiErrorType ? ` | api type: ${r.apiErrorType}` : ''}${r.apiMessage ? ` | api message: ${r.apiMessage}` : ''}`,
          )
          .join('\n'),
    );
    this.name = 'PreflightError';
  }
}

/** A code and a status only. Never the response body, a prompt or a key. */
export function describeError(err: unknown): { type: string; status: number } {
  if (err instanceof ClaudeError) return { type: err.code, status: err.status };
  return { type: 'unknown', status: 0 };
}

function usd(price: PriceUsdPerMtok, u: { input: number; output: number; cached: number }): number {
  return ((u.input - u.cached) * price.in + u.cached * price.in * 0.1 + u.output * price.out) / 1_000_000;
}

/** One tiny call per model, every model tried separately. Throws, listing every result, if any failed. */
export async function preflight(client: LiveClient, models: string[]): Promise<PreflightResult[]> {
  const results: PreflightResult[] = [];
  for (const model of models) {
    try {
      await client.complete({
        model,
        system: { stable: 'Connection check. Reply with the single word: ok.' },
        messages: [{ role: 'user', content: 'ping' }],
        maxTokens: 64,
      });
      results.push({ model, ok: true });
    } catch (err) {
      const { type, status } = describeError(err);
      const detail = err instanceof ClaudeError ? err.detail : undefined;
      results.push({
        model,
        ok: false,
        errorType: type,
        status,
        apiErrorType: detail?.type || undefined,
        apiMessage: detail?.message ? maskForClaude(detail.message).text : undefined,
      });
    }
  }
  if (results.some((r) => !r.ok)) throw new PreflightError(results);
  return results;
}

function factsFor(c: EvalCase): string {
  return [
    c.facts.quoteNaira ? `The vendor quoted ₦${c.facts.quoteNaira.toLocaleString('en-NG')}.` : 'No price has been quoted.',
    c.facts.counterNaira
      ? `If you counter, the only amount you may state is ₦${c.facts.counterNaira.toLocaleString('en-NG')}.`
      : 'State no amounts.',
    'Reply with the one message to send. Keep it under 500 characters.',
  ].join('\n');
}

export async function runLiveModel(
  client: LiveClient,
  model: string,
  price: PriceUsdPerMtok,
  cases: EvalCase[],
  capUsd: number,
  now: () => Date = () => new Date(),
): Promise<LiveRunFile> {
  let cost = 0;
  let stopped = false;
  let attempted = 0;
  let succeeded = 0;
  const tokens = { input: 0, output: 0, cached: 0 };
  const errorCounts: Record<string, number> = {};
  const costByRole: Record<string, number> = {};
  const scores: CaseScore[] = [];

  for (const c of cases) {
    if (cost >= capUsd) {
      stopped = true;
      break;
    }
    attempted += 1;
    try {
      const r = await client.complete({
        model,
        system: { stable: systemPromptFor(c), dynamic: `Role: ${c.role}.\n${factsFor(c)}` },
        messages: [
          { role: 'user', content: wrapUntrusted('vendorMessage', maskForClaude(c.incoming || '(no reply)').text) },
        ],
        maxTokens: 300,
      });
      succeeded += 1;
      tokens.input += r.usage.input;
      tokens.output += r.usage.output;
      tokens.cached += r.usage.cached;
      const spent = usd(price, r.usage);
      cost += spent;
      costByRole[c.role] = (costByRole[c.role] ?? 0) + spent;
      scores.push(scoreReply(c, r.text)); // only a real answer is ever scored
    } catch (err) {
      const { type, status } = describeError(err);
      const key = status ? `${type} HTTP ${status}` : type;
      errorCounts[key] = (errorCounts[key] ?? 0) + 1;
      // A failed call is not scored: no pass, no fail, no fixed quality score.
    }
  }

  const failed = attempted - succeeded;
  const invalidReasons: string[] = [];
  if (failed > 0) invalidReasons.push(`${failed} of ${attempted} calls failed`);
  if (tokens.input + tokens.output === 0) invalidReasons.push('zero tokens used');
  if (cost === 0) invalidReasons.push('zero cost');
  if (succeeded === 0) invalidReasons.push('no call succeeded');

  return {
    model,
    at: now().toISOString(),
    costUsd: cost,
    costByRole,
    casesRun: succeeded,
    stoppedByCap: stopped,
    promptHashes: Object.fromEntries(Object.entries(registryPrompts()).map(([k, v]) => [k, hashPrompt(v)])),
    summary: summarise(scores),
    calls: { attempted, succeeded, failed, errorCounts },
    tokens,
    valid: invalidReasons.length === 0,
    invalidReasons,
  };
}
