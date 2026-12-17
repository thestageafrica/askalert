import { ClaudeError, type ClaudeCallInput, type ClaudeCompletion } from '../../claude/client';
import { maskForClaude } from '../../claude/mask';
import { wrapUntrusted } from '../../claude/context';
import { MAX_WHATSAPP_CHARS } from '../../claude/runner';
import { scoreReply, summarise } from './checks';
import { referenceReply } from './reference';
import { hashPrompt } from './registry';
import { registryPrompts, systemPromptFor } from './prompts-under-test';
import type { LiveRunFile } from './report';
import type { CaseScore, EvalCase } from './types';

export type LiveClient = { complete: (input: ClaudeCallInput) => Promise<ClaudeCompletion> };
export type PriceUsdPerMtok = { in: number; out: number };

/** The five kinds of failure a report shows. */
export type FailureBucket = 'network' | 'timeout' | 'rate_limit' | 'server' | 'request';

export function bucketOf(type: string): FailureBucket {
  switch (type) {
    case 'network':
      return 'network';
    case 'timeout':
      return 'timeout';
    case 'rate_limited':
    case 'overloaded':
      return 'rate_limit';
    case 'server':
    case 'error':
      return 'server';
    default:
      return 'request'; // bad_request, auth, no_key, and anything unknown
  }
}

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

/** Saved after every case so a rerun repeats only what failed. Holds scores and counts, never reply text. */
/** Bump when a check or the request flow changes, so scores made under the old rules are never reused. */
export const HARNESS_VERSION = 3;

export type Checkpoint = {
  harness?: number;
  model: string;
  promptHashes: Record<string, string>;
  scores: Record<string, CaseScore>;
  tokens: { input: number; output: number; cached: number };
  costUsd: number;
  costByRole: Record<string, number>;
  /** Failed attempts by bucket, across every session. */
  failedAttempts: Record<FailureBucket, number>;
  sessions: number;
  /** The length rule, as production applies it: re-ask once, then the rules reply. Counts only. */
  length?: { firstTryTooLong: number; reasked: number; fellBackToRules: number };
};

export type CheckpointStore = { load: () => Checkpoint | null; save: (c: Checkpoint) => void };

export type LiveOptions = {
  capUsd: number;
  /** Cases in flight at once. */
  concurrency?: number;
  /** Rounds over the cases that are still unscored (the client retries inside each round). */
  maxPasses?: number;
  /** Wait between rounds, in ms. A dropped network can take minutes to come back. */
  passDelaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  store?: CheckpointStore;
  /** Counts from the client's own retries (it calls onRetry), by bucket. */
  retryLog?: Partial<Record<FailureBucket, number>>;
};

const emptyBuckets = (): Record<FailureBucket, number> => ({ network: 0, timeout: 0, rate_limit: 0, server: 0, request: 0 });

export async function runLiveModel(
  client: LiveClient,
  model: string,
  price: PriceUsdPerMtok,
  cases: EvalCase[],
  opts: LiveOptions,
): Promise<LiveRunFile> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? (() => new Date());
  const concurrency = Math.max(1, opts.concurrency ?? 3);
  const maxPasses = Math.max(1, opts.maxPasses ?? 3);
  const delays = opts.passDelaysMs ?? [20_000, 60_000, 120_000];
  const promptHashes = Object.fromEntries(Object.entries(registryPrompts()).map(([k, v]) => [k, hashPrompt(v)]));

  // Resume only if the prompts are the ones the saved scores were made with.
  const saved = opts.store?.load() ?? null;
  const resumed =
    saved && saved.harness === HARNESS_VERSION && saved.model === model && JSON.stringify(saved.promptHashes) === JSON.stringify(promptHashes) ? saved : null;
  const cp: Checkpoint = resumed ?? {
    harness: HARNESS_VERSION,
    model,
    promptHashes,
    scores: {},
    tokens: { input: 0, output: 0, cached: 0 },
    costUsd: 0,
    costByRole: {},
    failedAttempts: emptyBuckets(),
    sessions: 0,
    length: { firstTryTooLong: 0, reasked: 0, fellBackToRules: 0 },
  };
  cp.length ??= { firstTryTooLong: 0, reasked: 0, fellBackToRules: 0 };
  cp.sessions += 1;
  const caseIds = new Set(cases.map((c) => c.id));
  for (const id of Object.keys(cp.scores)) if (!caseIds.has(id)) delete cp.scores[id];
  const resumedCases = Object.keys(cp.scores).length;

  let attempted = 0;
  let stoppedByCap = false;
  const sessionFailures = emptyBuckets();
  const errorCounts: Record<string, number> = {};

  const one = async (c: EvalCase): Promise<void> => {
    if (cp.costUsd >= opts.capUsd) {
      stoppedByCap = true;
      return;
    }
    attempted += 1;
    try {
      const system = { stable: systemPromptFor(c), dynamic: `Role: ${c.role}.\n${factsFor(c)}` };
      const userMsg = { role: 'user' as const, content: wrapUntrusted('vendorMessage', maskForClaude(c.incoming || '(no reply)').text) };
      const pay = (u: { input: number; output: number; cached: number }) => {
        cp.tokens.input += u.input;
        cp.tokens.output += u.output;
        cp.tokens.cached += u.cached;
        const spent = usd(price, u);
        cp.costUsd += spent;
        cp.costByRole[c.role] = (cp.costByRole[c.role] ?? 0) + spent;
      };
      const r = await client.complete({ model, system, messages: [userMsg], maxTokens: 300 });
      pay(r.usage);
      let text = r.text;
      // The length rule, as in production: over one WhatsApp message, ask again once, then use the rules reply.
      if (text.length > MAX_WHATSAPP_CHARS) {
        cp.length!.firstTryTooLong += 1;
        cp.length!.reasked += 1;
        const again = await client.complete({
          model,
          system,
          messages: [
            userMsg,
            { role: 'assistant', content: text.slice(0, 1500) },
            { role: 'user', content: `That reply was too long (${text.length} characters). Write it again in under ${MAX_WHATSAPP_CHARS} characters, one short WhatsApp message, same meaning, no new figures.` },
          ],
          maxTokens: 300,
        });
        pay(again.usage);
        text = again.text;
        if (text.length > MAX_WHATSAPP_CHARS) {
          cp.length!.fellBackToRules += 1;
          text = referenceReply(c);
        }
      }
      cp.scores[c.id] = scoreReply(c, text); // only a real answer (or the rules reply after a length fallback) is ever scored
    } catch (err) {
      const { type, status } = describeError(err);
      const bucket = bucketOf(type);
      sessionFailures[bucket] += 1;
      cp.failedAttempts[bucket] += 1;
      const key = status ? `${type} HTTP ${status}` : type;
      errorCounts[key] = (errorCounts[key] ?? 0) + 1;
      // A failed call is never scored: no pass, no fail, no fixed quality figure.
    }
    opts.store?.save(cp); // saved as the run goes
  };

  const pool = async (pending: EvalCase[]): Promise<void> => {
    let next = 0;
    const worker = async () => {
      while (next < pending.length) {
        const c = pending[next];
        next += 1;
        if (c) await one(c);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker));
  };

  for (let pass = 1; pass <= maxPasses; pass += 1) {
    const pending = cases.filter((c) => !cp.scores[c.id]);
    if (pending.length === 0 || stoppedByCap) break;
    if (pass > 1) await sleep(delays[Math.min(pass - 2, delays.length - 1)] ?? 0);
    await pool(pending);
  }

  const scores = cases.map((c) => cp.scores[c.id]).filter((s): s is CaseScore => Boolean(s));
  const unscored = cases.length - scores.length;
  const invalidReasons: string[] = [];
  if (unscored > 0) invalidReasons.push(`${unscored} of ${cases.length} cases have no answer (failed after every retry)`);
  if (cp.tokens.input + cp.tokens.output === 0) invalidReasons.push('zero tokens used');
  if (cp.costUsd === 0) invalidReasons.push('zero cost');
  if (scores.length === 0) invalidReasons.push('no call succeeded');

  const retried = { ...emptyBuckets(), ...(opts.retryLog ?? {}) };
  return {
    model,
    at: now().toISOString(),
    costUsd: cp.costUsd,
    costByRole: cp.costByRole,
    casesRun: scores.length,
    stoppedByCap,
    promptHashes,
    summary: summarise(scores),
    calls: {
      attempted,
      succeeded: scores.length - resumedCases > 0 ? scores.length - resumedCases : 0,
      failed: unscored,
      errorCounts,
    },
    tokens: cp.tokens,
    valid: invalidReasons.length === 0,
    invalidReasons,
    failedByType: sessionFailures,
    recoveredByRetry: retried,
    resumedCases,
    sessions: cp.sessions,
    unscored,
    length: cp.length,
  };
}
