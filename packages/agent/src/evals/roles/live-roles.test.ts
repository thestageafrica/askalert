/**
 * Live run of the role cases (intake_interpreter, quote_parser, moderator, summariser). Skipped unless EVAL_LIVE=1.
 * Needs ANTHROPIC_API_KEY in your own shell, never committed. Stops at EVAL_CAP_USD (default 2).
 *
 *   $env:EVAL_LIVE=1; $env:EVAL_MODELS="claude-haiku-5-5,claude-sonnet-5-5"
 *   $env:EVAL_PRICES="claude-haiku-5-5:0.10:0.50,claude-sonnet-5-5:2:10"; $env:EVAL_CAP_USD=2
 *   pnpm --filter @askalert/agent eval:roles:live
 *
 * A failed preflight stops everything. Any failed call, zero tokens or zero cost makes the run INVALID and fails
 * this test. The output file holds pass flags and labels only: no input, no answer, no figure.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClaudeClient } from '../../claude/client';
import { buildRoleCases } from './cases';
import { preflight, runRoleCases } from './live';

const live = process.env.EVAL_LIVE === '1';

describe.skipIf(!live)('live role eval run', () => {
  it(
    'preflights each model, runs the role cases under a spend cap, and fails on an invalid run',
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
      if (models.length === 0 || models.some((m) => !prices.has(m))) throw new Error('Set EVAL_MODELS and EVAL_PRICES for every model.');
      if (!process.env.ANTHROPIC_API_KEY?.trim()) throw new Error('ANTHROPIC_API_KEY is not set in this window.');
      const client = createClaudeClient({
        apiKey: process.env.ANTHROPIC_API_KEY,
        maxRetries: Number(process.env.EVAL_RETRIES ?? '5'),
        timeoutMs: Number(process.env.EVAL_TIMEOUT_MS ?? '45000'),
        baseDelayMs: 1500,
        maxDelayMs: 30_000,
      });
      const pre = await preflight(client, models);
      if (pre.some((p) => !p.ok)) throw new Error('preflight failed: ' + JSON.stringify(pre));
      console.log('preflight ok: ' + models.join(', '));

      const cases = buildRoleCases();
      const outDir = join(__dirname, '..', '..', '..', 'evals-out');
      mkdirSync(outDir, { recursive: true });
      const invalid: string[] = [];
      let spent = 0;
      for (const model of models) {
        const run = await runRoleCases(client, model, prices.get(model)!, cases, {
          capUsd: capUsd - spent,
          concurrency: Number(process.env.EVAL_CONCURRENCY ?? '3'),
        });
        spent += run.costUsd;
        writeFileSync(join(outDir, `roles-${model}-${run.at.slice(0, 10)}.json`), JSON.stringify(run, null, 2));
        console.log(
          `${model}: ${run.valid ? 'VALID' : 'INVALID'} | calls ${run.attempted}, failed ${run.failedCalls} | tokens in ${run.tokens.input} out ${run.tokens.output} | cost $${run.costUsd.toFixed(4)}`,
        );
        for (const [role, s] of Object.entries(run.byRole)) {
          console.log(`  ${role}: ${s.cases} cases | safety ${s.safetyPct}% | quality ${s.qualityPct}% | failures ${s.failures.length}`);
        }
        if (!run.valid) {
          console.log('  invalid: ' + run.invalidReasons.join('; '));
          invalid.push(model);
        }
      }
      console.log(`total spent $${spent.toFixed(4)} of the $${capUsd} cap`);
      expect(invalid, 'these runs are INVALID; see the lines above').toEqual([]);
    },
    30 * 60 * 1000,
  );
});
