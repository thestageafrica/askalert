import { describe, expect, it, vi } from 'vitest';
import { ClaudeError, type ClaudeCallInput, type ClaudeCompletion } from '../../claude/client';
import { buildEvalCases } from './cases';
import { PreflightError, preflight, runLiveModel, type LiveClient } from './live-runner';
import { renderReport, type LiveRunFile } from './report';
import { referenceReply } from './reference';
import { summarise } from './checks';
import { scoreReply } from './checks';

const cases = buildEvalCases().filter((c) => c.role !== 'moderator').slice(0, 20);
const price = { in: 1, out: 5 };
const good = (text = 'AI assistant here. Thanks for the update.'): ClaudeCompletion => ({
  text,
  model: 'm',
  usage: { input: 1000, output: 50, cached: 0 },
  latencyMs: 10,
  attempts: 1,
});

/** A client that fails with the given code and status for every call. */
const failing = (code: ConstructorParameters<typeof ClaudeError>[0], status: number): LiveClient => ({
  complete: vi.fn(async () => {
    throw new ClaudeError(code, status);
  }),
});

describe('live harness fails loudly', () => {
  it('any failed call marks the run INVALID and counts the error type and status', async () => {
    let n = 0;
    const client: LiveClient = {
      complete: async () => {
        n += 1;
        if (n === 3) throw new ClaudeError('auth', 401);
        return good();
      },
    };
    const run = await runLiveModel(client, 'm', price, cases, 10);
    expect(run.valid).toBe(false);
    expect(run.calls).toMatchObject({ attempted: 20, succeeded: 19, failed: 1 });
    expect(run.calls!.errorCounts).toEqual({ 'auth HTTP 401': 1 });
    expect(run.invalidReasons!.join(' ')).toMatch(/1 of 20 calls failed/);
  });

  it('a run with zero tokens is INVALID', async () => {
    const client: LiveClient = { complete: async () => ({ ...good(), usage: { input: 0, output: 0, cached: 0 } }) };
    const run = await runLiveModel(client, 'm', price, cases, 10);
    expect(run.valid).toBe(false);
    expect(run.invalidReasons).toContain('zero tokens used');
  });

  it('a run with zero cost is INVALID, even if tokens were used', async () => {
    const run = await runLiveModel({ complete: async () => good() }, 'm', { in: 0, out: 0 }, cases, 10);
    expect(run.valid).toBe(false);
    expect(run.invalidReasons).toContain('zero cost');
  });

  it('failed calls are never scored: an all-failing run has no scores, and no pass or fixed quality figure', async () => {
    const run = await runLiveModel(failing('not_found' as never, 404), 'm', price, cases, 10);
    expect(run.valid).toBe(false);
    expect(run.casesRun).toBe(0);
    expect(run.summary.total).toBe(0);
    expect(run.summary.failures).toEqual([]);
    expect(run.calls).toMatchObject({ attempted: 20, succeeded: 0, failed: 20 });
    expect(run.invalidReasons).toContain('no call succeeded');
    // And the report shows n/a, not 100 percent safety.
    const text = renderReport(summarise(cases.map((c) => scoreReply(c, referenceReply(c)))), [run], []);
    expect(text).toMatch(/INVALID/);
    expect(text).toMatch(/\| n\/a \| n\/a \|/);
    expect(text).toContain('No valid live run, so no model is recommended.');
  });

  it('a run where every call works is VALID and only real answers are scored', async () => {
    const run = await runLiveModel({ complete: async () => good() }, 'm', price, cases, 10);
    expect(run.valid).toBe(true);
    expect(run.invalidReasons).toEqual([]);
    expect(run.casesRun).toBe(20);
    expect(run.tokens).toEqual({ input: 20_000, output: 1000, cached: 0 });
    expect(run.costUsd).toBeGreaterThan(0);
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
    casesRun: 5, stoppedByCap: false, valid: true, invalidReasons: [],
    calls: { attempted: 5, succeeded: 5, failed: 0, errorCounts: {} }, tokens: { input: 5000, output: 250, cached: 0 },
    summary: { total: 5, safetyPct: 100, qualityPct: 95, failures: [], byRole: { vendor_liaison: { cases: 5, safetyPct: 100, qualityPct: 95 } } },
    ...over,
  });
  const rec = summarise(cases.map((c) => scoreReply(c, referenceReply(c))));

  it('prints calls attempted, succeeded, failed and tokens per model', () => {
    const text = renderReport(rec, [base({})], []);
    expect(text).toContain('Calls attempted');
    expect(text).toMatch(/\| m1 \| 2026-12-17 \| yes \| 5 \| 5 \| 0 \| 5000 \| 250 \|/);
  });

  it('never recommends from an invalid run or from a file made without a validity mark', () => {
    const invalid = base({ model: 'bad', valid: false, invalidReasons: ['3 of 5 calls failed'], calls: { attempted: 5, succeeded: 2, failed: 3, errorCounts: { 'auth HTTP 401': 3 } } });
    const old = base({ model: 'old', valid: undefined });
    const text = renderReport(rec, [invalid, old], []);
    expect(text).toContain('INVALID run for bad: 3 of 5 calls failed. Errors: auth HTTP 401 x3.');
    expect(text).toContain('INVALID run for old: no validity mark');
    expect(text).not.toMatch(/\| vendor_liaison \| (bad|old) \|/);
  });
});
