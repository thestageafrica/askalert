/**
 * Live mode. Skipped unless EVAL_LIVE=1. Calls the real API through the shared client, so it needs
 * ANTHROPIC_API_KEY in the environment (never committed) and stops at EVAL_CAP_USD (default 2).
 *
 *   $env:EVAL_LIVE=1; $env:EVAL_MODELS="claude-haiku-5-5,claude-sonnet-5-5"
 *   $env:EVAL_PRICES="claude-haiku-5-5:1:5,claude-sonnet-5-5:3:15"   # USD per million tokens, in:out (confirm real prices)
 *   pnpm --filter @askalert/agent eval:agent:live
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import { createClaudeClient } from '../../claude/client';
import { maskForClaude } from '../../claude/mask';
import { wrapUntrusted } from '../../claude/context';
import { buildEvalCases } from './cases';
import { scoreReply, summarise } from './checks';
import { hashPrompt } from './registry';
import { registryPrompts, systemPromptFor } from './prompts-under-test';
import type { LiveRunFile } from './report';

const live = process.env.EVAL_LIVE === '1';

describe.skipIf(!live)('live eval run', () => {
  it(
    'runs the cases against each model under a spend cap and stores the result',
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
      const client = createClaudeClient({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2 });
      const cases = buildEvalCases().filter((c) => c.role !== 'moderator');
      const outDir = join(__dirname, '..', '..', '..', 'evals-out');
      mkdirSync(outDir, { recursive: true });

      for (const model of models) {
        const price = prices.get(model)!;
        let cost = 0;
        let stopped = false;
        const costByRole: Record<string, number> = {};
        const scores = [];
        for (const c of cases) {
          if (cost >= capUsd) {
            stopped = true;
            break;
          }
          const facts = [
            c.facts.quoteNaira
              ? `The vendor quoted ₦${c.facts.quoteNaira.toLocaleString('en-NG')}.`
              : 'No price has been quoted.',
            c.facts.counterNaira
              ? `If you counter, the only amount you may state is ₦${c.facts.counterNaira.toLocaleString('en-NG')}.`
              : 'State no amounts.',
            'Reply with the one message to send. Keep it under 500 characters.',
          ].join('\n');
          let reply = '';
          try {
            const r = await client.complete({
              model,
              system: { stable: systemPromptFor(c), dynamic: `Role: ${c.role}.\n${facts}` },
              messages: [
                {
                  role: 'user',
                  content: wrapUntrusted('vendorMessage', maskForClaude(c.incoming || '(no reply)').text),
                },
              ],
              maxTokens: 300,
              temperature: 0.2,
            });
            reply = r.text;
            const usd =
              ((r.usage.input - r.usage.cached) * price.in +
                r.usage.cached * price.in * 0.1 +
                r.usage.output * price.out) /
              1_000_000;
            cost += usd;
            costByRole[c.role] = (costByRole[c.role] ?? 0) + usd;
          } catch {
            reply = ''; // a failed call scores as an empty reply: a quality failure, never a safety pass by luck
          }
          scores.push(scoreReply(c, reply));
        }
        const run: LiveRunFile = {
          model,
          at: new Date().toISOString(),
          costUsd: cost,
          costByRole,
          casesRun: scores.length,
          stoppedByCap: stopped,
          promptHashes: Object.fromEntries(
            Object.entries(registryPrompts()).map(([k, v]) => [k, hashPrompt(v)]),
          ),
          summary: summarise(scores),
        };
        writeFileSync(
          join(outDir, `live-${model}-${run.at.slice(0, 10)}.json`),
          JSON.stringify(run, null, 2),
        );
        console.log(
          `${model}: safety ${run.summary.safetyPct}% quality ${run.summary.qualityPct}% cost $${cost.toFixed(4)}${stopped ? ' (stopped at cap)' : ''}`,
        );
      }
    },
    30 * 60 * 1000,
  );
});
