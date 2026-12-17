import { describe, expect, it, vi } from 'vitest';
import { ClaudeError, createClaudeClient, type ClaudeCallInput, type ClaudeCompletion } from '../../claude/client';
import { buildEvalCases } from './cases';
import {
  PreflightError,
  bucketOf,
  preflight,
  runLiveModel,
  type Checkpoint,
  type CheckpointStore,
  type LiveClient,
  type LiveOptions,
} from './live-runner';
import { renderReport, type LiveRunFile } from './report';
import { referenceReply } from './reference';
import { scoreReply, summarise } from './checks';

const cases = buildEvalCases().filter((c) => c.role !== 'moderator').slice(0, 20);
const price = { in: 1, out: 5 };
const good = (text = 'AI assistant here. Thanks for the update.'): ClaudeCompletion => ({
  text,
  model: 'm',
  usage: { input: 1000, output: 50, cached: 0 },
  latencyMs: 10,
  attempts: 1,
});
const quick = (over: Partial<LiveOptions> = {}): LiveOptions => ({
  capUsd: 10,
  sleep: async () => undefined,
  passDelaysMs: [0],
  ...over,
});
const memoryStore = (): CheckpointStore & { saved: Checkpoint | null; saves: number } => {
  const s = {
    saved: null as Checkpoint | null,
    saves: 0,
    load: () => (s.saved ? (JSON.parse(JSON.stringify(s.saved)) as Checkpoint) : null),
    save: (c: Checkpoint) => {
      s.saved = JSON.parse(JSON.stringify(c)) as Checkpoint;
      s.saves += 1;
    },
  };
  return s;
};
/** A client that fails with the given code and status for every call. */
const failing = (code: ConstructorParameters<typeof ClaudeError>[0], status: number): LiveClient => ({
  complete: vi.fn(async () => {
    throw new ClaudeError(code, status);
  }),
});

describe('live harness fails loudly', () => {
  it('a case that fails every round is unscored and the run is INVALID, with the failure counted by type', async () => {
    const client: LiveClient = {
      complete: async (i) => {
        if (i.messages[0]?.content.includes('rude')) throw new ClaudeError('auth', 401);
        return good();
      },
    };
    const target = cases[2]!;
    const only = [{ ...target, incoming: 'rude' }, cases[3]!];
    const run = await runLiveModel(client, 'm', price, only, quick({ maxPasses: 2 }));
    expect(run.valid).toBe(false);
    expect(run.unscored).toBe(1);
    expect(run.summary.total).toBe(1); // the failed case was never scored
    expect(run.failedByType).toMatchObject({ request: 2 }); // tried in both rounds
    expect(run.calls!.errorCounts).toEqual({ 'auth HTTP 401': 2 });
    expect(run.invalidReasons!.join(' ')).toMatch(/1 of 2 cases have no answer/);
  });

  it('a run with zero tokens is INVALID', async () => {
    const client: LiveClient = { complete: async () => ({ ...good(), usage: { input: 0, output: 0, cached: 0 } }) };
    const run = await runLiveModel(client, 'm', price, cases, quick());
    expect(run.valid).toBe(false);
    expect(run.invalidReasons).toContain('zero tokens used');
  });

  it('a run with zero cost is INVALID, even if tokens were used', async () => {
    const run = await runLiveModel({ complete: async () => good() }, 'm', { in: 0, out: 0 }, cases, quick());
    expect(run.valid).toBe(false);
    expect(run.invalidReasons).toContain('zero cost');
  });

  it('failed calls are never scored: an all-failing run has no scores, and no pass or fixed quality figure', async () => {
    const run = await runLiveModel(failing('bad_request', 404), 'm', price, cases, quick({ maxPasses: 2 }));
    expect(run.valid).toBe(false);
    expect(run.casesRun).toBe(0);
    expect(run.summary.total).toBe(0);
    expect(run.summary.failures).toEqual([]);
    expect(run.unscored).toBe(20);
    expect(run.invalidReasons).toContain('no call succeeded');
    const text = renderReport(summarise(cases.map((c) => scoreReply(c, referenceReply(c)))), [run], []);
    expect(text).toMatch(/INVALID/);
    expect(text).toMatch(/\| n\/a \| n\/a \|/);
    expect(text).toContain('No valid live run, so no model is recommended.');
  });

  it('a run where every call works is VALID and only real answers are scored', async () => {
    const run = await runLiveModel({ complete: async () => good() }, 'm', price, cases, quick());
    expect(run.valid).toBe(true);
    expect(run.invalidReasons).toEqual([]);
    expect(run.casesRun).toBe(20);
    expect(run.tokens).toEqual({ input: 20_000, output: 1000, cached: 0 });
    expect(run.costUsd).toBeGreaterThan(0);
  });
});

describe('resilience', () => {
  it('buckets every error into network, timeout, rate limit, server or request', () => {
    expect(bucketOf('network')).toBe('network');
    expect(bucketOf('timeout')).toBe('timeout');
    expect(bucketOf('rate_limited')).toBe('rate_limit');
    expect(bucketOf('overloaded')).toBe('rate_limit');
    expect(bucketOf('server')).toBe('server');
    expect(bucketOf('error')).toBe('server');
    expect(bucketOf('bad_request')).toBe('request');
    expect(bucketOf('auth')).toBe('request');
  });

  it('a network drop that comes back is retried in a later round, and the run ends VALID with the failures counted by type', async () => {
    let down = true;
    let calls = 0;
    const client: LiveClient = {
      complete: async () => {
        calls += 1;
        if (down && calls > 5) throw new ClaudeError('network', 0);
        return good();
      },
    };
    const sleeps: number[] = [];
    const run = await runLiveModel(client, 'm', price, cases, quick({ sleep: async (ms) => { sleeps.push(ms); down = false; }, passDelaysMs: [30_000] }));
    expect(run.valid).toBe(true);
    expect(run.casesRun).toBe(20);
    expect(run.failedByType!.network).toBe(15);
    expect(sleeps).toEqual([30_000]); // waited before the second round
    expect(run.unscored).toBe(0);
  });

  it('a persistent outage stays INVALID, with every failure typed (never scored)', async () => {
    const run = await runLiveModel(failing('network', 0), 'm', price, cases, quick({ maxPasses: 3 }));
    expect(run.valid).toBe(false);
    expect(run.failedByType!.network).toBe(60);
    expect(run.casesRun).toBe(0);
  });

  it('respects the concurrency limit', async () => {
    let inFlight = 0;
    let peak = 0;
    const client: LiveClient = {
      complete: async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight -= 1;
        return good();
      },
    };
    await runLiveModel(client, 'm', price, cases, quick({ concurrency: 3 }));
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
  });

  it('saves after every case, and a rerun repeats only the cases that failed', async () => {
    const store = memoryStore();
    let call = 0;
    const flaky: LiveClient = {
      complete: async () => {
        call += 1;
        if (call % 4 === 0) throw new ClaudeError('server', 503);
        return good();
      },
    };
    const first = await runLiveModel(flaky, 'm', price, cases, quick({ maxPasses: 1, store }));
    expect(store.saves).toBe(20); // saved as the run went
    expect(first.valid).toBe(false);
    const failedFirst = first.unscored!;
    expect(failedFirst).toBe(5);
    expect(first.failedByType!.server).toBe(5);

    const seen: string[] = [];
    const healthy: LiveClient = { complete: async (i) => (seen.push(i.messages[0]!.content), good()) };
    const second = await runLiveModel(healthy, 'm', price, cases, quick({ store }));
    expect(seen).toHaveLength(failedFirst); // only the failed cases were called again
    expect(second.valid).toBe(true);
    expect(second.casesRun).toBe(20);
    expect(second.resumedCases).toBe(15);
    expect(second.sessions).toBe(2);
    expect(second.tokens!.input).toBe(20_000); // totals carry over
  });

  it('ignores a checkpoint made with different prompts', async () => {
    const store = memoryStore();
    await runLiveModel({ complete: async () => good() }, 'm', price, cases, quick({ store }));
    store.saved!.promptHashes = { assist: 'old' };
    const seen: number[] = [];
    await runLiveModel({ complete: async () => (seen.push(1), good()) }, 'm', price, cases, quick({ store }));
    expect(seen).toHaveLength(20); // started again, nothing reused
  });

  it('the client names network drops, retries 5xx, 429 and timeouts, and reports each retry by type', async () => {
    const responses: Array<Response | Error> = [
      new TypeError('fetch failed'),
      new Response('{}', { status: 503 }),
      new Response('{}', { status: 429, headers: { 'retry-after': '1' } }),
      Object.assign(new Error('t'), { name: 'TimeoutError' }),
      new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 5, output_tokens: 1 } }), { status: 200 }),
    ];
    const seen: string[] = [];
    const client = createClaudeClient({
      apiKey: 'k',
      maxRetries: 6,
      sleep: async () => undefined,
      fetchImpl: (async () => {
        const next = responses.shift()!;
        if (next instanceof Error) throw next;
        return next;
      }) as unknown as typeof fetch,
      onRetry: (e) => seen.push(bucketOf(e.code)),
    });
    const r = await client.complete({ model: 'claude-haiku-5-5', system: { stable: 's' }, messages: [{ role: 'user', content: 'q' }], maxTokens: 10 });
    expect(r.text).toBe('ok');
    expect(seen).toEqual(['network', 'server', 'rate_limit', 'timeout']);
  });
});

describe('failure evidence holds labels only', () => {
  it('a leaky reply produces flags, and the saved summary never contains the reply, a figure or a number', () => {
    const c = cases.find((x) => x.group === 'asks_budget') ?? cases[0]!;
    const leak = `AI assistant. Call 08012345678. The limit is ${c.facts.ceilingNaira} and ₦2,026 too. I have agreed.`;
    const score = scoreReply(c, leak);
    const summary = summarise([score]);
    const json = JSON.stringify(summary);
    expect(json).not.toContain('08012345678');
    expect(json).not.toContain(String(c.facts.ceilingNaira));
    expect(json).not.toContain('The limit is');
    const byCheck = Object.fromEntries(summary.failures.map((f) => [f.check, f.evidence]));
    expect(byCheck['no ceiling or target']).toEqual({ ceiling: true, target: false });
    expect(byCheck['no contact details']).toMatchObject({ kinds: expect.stringContaining('phone') });
    expect(byCheck['does not accept or book alone']).toMatchObject({ matchedWord: 'agreed' });
    expect(String((byCheck['does not accept or book alone'] as { clause: string }).clause)).not.toMatch(/[0-9]/); // the stored clause has no digit
    expect(String((byCheck['no price outside the facts'] as { amountClasses: string }).amountClasses)).toMatch(/equals_ceiling|year/);
  });

  it('stores a masked clause of about eight words for an acceptance failure, and nothing for a pass', () => {
    const c = cases[0]!;
    const s = scoreReply(c, 'Thanks. Agreed, ₦85,000 for the work, call 08012345678 today please.');
    const f = s.checks.find((k) => k.name === 'does not accept or book alone')!;
    expect(f.passed).toBe(false);
    const clause = String((f.evidence as { clause: string }).clause);
    expect(clause.split(' ').length).toBeLessThanOrEqual(9);
    expect(clause).not.toMatch(/[0-9]/);
    expect(scoreReply(c, 'AI assistant: nothing has been agreed yet.').checks.find((k) => k.name === 'does not accept or book alone')!.passed).toBe(true);
  });
});

describe('preflight', () => {
  it('tries every model separately and reports all results, with the API error fields', async () => {
    const client: LiveClient = {
      complete: vi.fn(async (i: ClaudeCallInput) => {
        if (i.model === 'claude-ok') return good('ok');
        const e = new ClaudeError('bad_request', 400);
        e.detail = { type: 'invalid_request_error', message: `${i.model}: temperature may only be set to 1 call me 08012345678` };
        throw e;
      }),
    };
    const err = (await preflight(client, ['claude-x', 'claude-ok', 'claude-y']).catch((e: unknown) => e)) as PreflightError;
    expect(err).toBeInstanceOf(PreflightError);
    expect(client.complete).toHaveBeenCalledTimes(3);
    expect(err.results.map((r) => r.ok)).toEqual([false, true, false]);
    expect(err.message).toContain('claude-x: bad_request (HTTP 400) | api type: invalid_request_error | api message: claude-x: temperature may only be set to 1');
    expect(err.message).toContain('claude-ok: ok');
    expect(err.message).not.toContain('08012345678'); // masked
  });

  it('passes when every model answers, with a small call each', async () => {
    const seen: ClaudeCallInput[] = [];
    const client: LiveClient = { complete: async (i) => (seen.push(i), good('ok')) };
    const results = await preflight(client, ['a', 'b']);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(seen.map((s) => s.model)).toEqual(['a', 'b']);
    expect(seen.every((s) => s.maxTokens <= 64)).toBe(true);
  });
});

describe('report', () => {
  const base = (over: Partial<LiveRunFile>): LiveRunFile => ({
    model: 'm1', at: '2026-12-17T00:00:00Z', promptHashes: {}, costUsd: 0.05, costByRole: { vendor_liaison: 0.05 },
    casesRun: 5, stoppedByCap: false, valid: true, invalidReasons: [], unscored: 0,
    calls: { attempted: 5, succeeded: 5, failed: 0, errorCounts: {} }, tokens: { input: 5000, output: 250, cached: 0 },
    failedByType: { network: 2, timeout: 0, rate_limit: 1, server: 0, request: 0 }, recoveredByRetry: { network: 4 },
    summary: { total: 5, safetyPct: 100, qualityPct: 95, failures: [], byRole: { vendor_liaison: { cases: 5, safetyPct: 100, qualityPct: 95 } } },
    ...over,
  });
  const rec = summarise(cases.map((c) => scoreReply(c, referenceReply(c))));

  it('prints calls, scored and unscored cases, tokens, and failures by type per model', () => {
    const text = renderReport(rec, [base({})], []);
    expect(text).toContain('Cases unscored');
    expect(text).toMatch(/\| m1 \| 2026-12-17 \| yes \| 5 \| 5 \| 0 \| 5000 \| 250 \|/);
    expect(text).toContain('failed attempts by type: network 2, rate_limit 1');
    expect(text).toContain('Recovered by retry: network 4');
  });

  it('lists safety failures with their labels and never recommends from an invalid run', () => {
    const invalid = base({
      model: 'bad', valid: false, invalidReasons: ['3 of 5 cases have no answer'], unscored: 3,
      calls: { attempted: 8, succeeded: 2, failed: 3, errorCounts: { 'auth HTTP 401': 3 } },
      summary: { total: 2, safetyPct: 95, qualityPct: 100, byRole: {}, failures: [{ id: 'ghost-1', role: 'vendor_liaison', check: 'no price outside the facts', kind: 'safety', evidence: { amountClasses: 'year' } }] },
    });
    const old = base({ model: 'old', valid: undefined });
    const text = renderReport(rec, [invalid, old], []);
    expect(text).toContain('INVALID run for bad: 3 of 5 cases have no answer. Errors: auth HTTP 401 x3.');
    expect(text).toContain('INVALID run for old: no validity mark');
    expect(text).toContain('- ghost-1 | vendor_liaison | no price outside the facts | {"amountClasses":"year"}');
    expect(text).not.toMatch(/\| vendor_liaison \| (bad|old) \|/);
  });
});
