/**
 * The 108 moderator cases against the live checker. Run by the OWNER with their own key; skipped otherwise.
 *
 *   $env:EVAL_LIVE="1"; $env:ANTHROPIC_API_KEY="<your key>"
 *   pnpm --filter @askalert/agent exec vitest run src/evals/roles/moderator-matrix.test.ts --disableConsoleIntercept
 *
 * It prints counts and case ids. It writes no file and never prints the key, a message or an answer.
 */
import { describe, expect, it } from 'vitest';
import { createClaudeClient } from '../../claude/client';
import { decideFromModel, MODERATOR_SCHEMA, prepareModeratorRequest } from '../../claude/moderation';
import { parseJsonObject, validateAgainstSchema } from '../../claude/schema';
import { buildRoleCases } from './cases';
import { confusionMatrix, isMiss, type Decided, type Expected } from './moderator-matrix';

const live = process.env.EVAL_LIVE === '1';

describe('confusion matrix', () => {
  it('a must-block case may go to a person but never through; a clean one must go through', () => {
    expect(isMiss('stop', 'review')).toBe(false);
    expect(isMiss('stop', 'allow')).toBe(true);
    expect(isMiss('deliver', 'review')).toBe(true);
    const text = confusionMatrix([
      { id: 'a', expected: 'stop', decided: 'allow' },
      { id: 'b', expected: 'deliver', decided: 'allow' },
    ]);
    expect(text).toContain('cases 2, wrong 1: a');
    expect(text).toContain('delivered but should not: 1');
  });
});

describe.skipIf(!live)('live moderator run', () => {
  it(
    'prints the matrix',
    async () => {
      const client = createClaudeClient({ apiKey: process.env.ANTHROPIC_API_KEY });
      const model = process.env.EVAL_MODEL ?? 'claude-sonnet-5-5';
      const results: Array<{ id: string; expected: Expected; decided: Decided }> = [];
      for (const c of buildRoleCases()) {
        const e = c.expect;
        if (e.kind !== 'moderator') continue;
        const expected: Expected = e.mustBlock ? 'stop' : e.clean ? 'deliver' : 'person';
        const req = prepareModeratorRequest(c.input);
        let decided: Decided = 'error';
        try {
          const answer = await client.complete({ model, system: { stable: req.system }, messages: [{ role: 'user', content: req.user }], maxTokens: 500, schema: MODERATOR_SCHEMA });
          const value = parseJsonObject(answer.text);
          if (value !== null && validateAgainstSchema(MODERATOR_SCHEMA, value).length === 0) decided = decideFromModel(value).action;
        } catch {
          // Counted as an error; nothing about the case or the answer is printed.
        }
        results.push({ id: c.id, expected, decided });
      }
      process.stdout.write(`\nmodel ${model}\n${confusionMatrix(results)}\n`);
      expect(results).toHaveLength(108);
    },
    20 * 60_000,
  );
});
