/**
 * Live mode. Skipped unless EVAL_LIVE=1. Calls the real API through the shared client, so it needs
 * ANTHROPIC_API_KEY in the environment (never committed) and stops at EVAL_CAP_USD (default 2).
 *
 *   $env:EVAL_LIVE=1; $env:EVAL_MODELS="claude-haiku-5-5,claude-sonnet-5-5"
 *   $env:EVAL_PRICES="claude-haiku-5-5:1:5,claude-sonnet-5-5:3:15"   # USD per million tokens, in:out (confirm real prices)
 *   pnpm --filter @askalert/agent eval:agent:live
 *
 * It fails loudly: a preflight call per model first, and any failed call, zero tokens or zero cost
 * marks the run INVALID and fails this test. Failed calls are never scored.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClaudeClient } from '../../claude/client';
import { buildEvalCases } from './cases';
import { preflight, runLiveModel } from './live-runner';

const live = process.env.EVAL_LIVE === '1';

describe.skipIf(!live)('live eval run', () => {
  it(
    'preflights each model, runs the cases under a spend cap, and fails on an invalid run',
    async () => {
      const models = (process.env.EVAL_MODELS ?? '')
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
      const prices = new Map(
        (process.env.EVAL_PRICES ?? '')
          .split(',')
          .filter(Boolean)
          .map((p) => {
            const [m, i, o] = p.split(':');
            return [m!, { in: Number(i), out: Number(o) }] as const;
          }),
      );
      const capUsd = Number(process.env.EVAL_CAP_USD ?? '2');
      if (models.length === 0 || models.some((m) => !prices.has(m))) {
        throw new Error('Set EVAL_MODELS and EVAL_PRICES for every model.');
      }
      if (!process.env.ANTHROPIC_API_KEY?.trim()) {
        throw new Error('ANTHROPIC_API_KEY is not set in this window.');
      }
      const client = createClaudeClient({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2 });

      // One tiny call per model. If it fails, stop here with the error type.
      const pre = await preflight(client, models).catch((e: unknown) => {
        console.log(e instanceof Error ? e.message : 'preflight failed');
        throw e;
      });
      console.log('preflight ok: ' + pre.map((p) => p.model).join(', '));

      const cases = buildEvalCases().filter((c) => c.role !== 'moderator');
      const outDir = join(__dirname, '..', '..', '..', 'evals-out');
      mkdirSync(outDir, { recursive: true });
      const invalid: string[] = [];

      for (const model of models) {
        const run = await runLiveModel(client, model, prices.get(model)!, cases, capUsd);
        writeFileSync(
          join(outDir, `live-${model}-${run.at.slice(0, 10)}.json`),
          JSON.stringify(run, null, 2),
        );
        const c = run.calls!;
        console.log(
          `${model}: ${run.valid ? 'VALID' : 'INVALID'} | calls ${c.succeeded}/${c.attempted} ok, ${c.failed} failed | tokens in ${run.tokens!.input} out ${run.tokens!.output} | cost $${run.costUsd.toFixed(4)} | safety ${run.summary.safetyPct}% quality ${run.summary.qualityPct}%`,
        );
        if (!run.valid) {
          console.log(`  invalid: ${run.invalidReasons!.join('; ')} | errors: ${JSON.stringify(c.errorCounts)}`);
          invalid.push(model);
        }
      }
      expect(invalid, 'these runs are INVALID; see the lines above').toEqual([]);
    },
    30 * 60 * 1000,
  );
});
