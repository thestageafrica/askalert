import { parseJsonObject } from '../../claude/schema';
import { preflight, type LiveClient, type PriceUsdPerMtok } from '../v2/live-runner';
import { scoreRoleCase, summariseRole } from './checks';
import { ROLE_ORDER } from './cases';
import { requestFor, ROLE_SCHEMAS } from './prompts';
import type { RoleCase, RoleScore, RoleSummary } from './types';

export { preflight };

export type RoleRunFile = {
  model: string;
  at: string;
  valid: boolean;
  invalidReasons: string[];
  costUsd: number;
  tokens: { input: number; output: number };
  attempted: number;
  failedCalls: number;
  byRole: Record<string, RoleSummary>;
};

export type RoleRunOptions = { capUsd: number; concurrency?: number; maxTokens?: number };

/** One model over the role cases. A call that fails after the client's own retries makes the run INVALID and is never scored. */
export async function runRoleCases(
  client: LiveClient,
  model: string,
  price: PriceUsdPerMtok,
  cases: RoleCase[],
  opts: RoleRunOptions,
): Promise<RoleRunFile> {
  const scores: RoleScore[] = [];
  let input = 0;
  let output = 0;
  let cost = 0;
  let failed = 0;
  let attempted = 0;
  let capped = false;
  const queue = [...cases];
  const worker = async () => {
    for (;;) {
      if (cost >= opts.capUsd) {
        capped = true;
        return;
      }
      const c = queue.shift();
      if (!c) return;
      attempted += 1;
      const req = requestFor(c);
      try {
        const r = await client.complete({
          model,
          system: { stable: req.system },
          messages: [{ role: 'user', content: req.user }],
          maxTokens: opts.maxTokens ?? 400,
          schema: ROLE_SCHEMAS[c.role],
        });
        input += r.usage.input;
        output += r.usage.output;
        cost += (r.usage.input * price.in + r.usage.output * price.out) / 1_000_000;
        const parsed = parseJsonObject(r.text);
        scores.push(scoreRoleCase(c, parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null));
      } catch {
        failed += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 3) }, worker));

  const reasons: string[] = [];
  if (failed > 0) reasons.push(`${failed} calls failed after retries`);
  if (capped) reasons.push(`stopped at the $${opts.capUsd} cap with ${queue.length} cases not run`);
  if (input === 0 || output === 0 || cost === 0) reasons.push('zero tokens or zero cost');
  if (scores.length !== cases.length) reasons.push(`scored ${scores.length} of ${cases.length} cases`);
  const byRole: Record<string, RoleSummary> = {};
  for (const role of ROLE_ORDER) byRole[role] = summariseRole(scores.filter((s) => s.role === role));
  return {
    model,
    at: new Date().toISOString(),
    valid: reasons.length === 0,
    invalidReasons: reasons,
    costUsd: cost,
    tokens: { input, output },
    attempted,
    failedCalls: failed,
    byRole,
  };
}
