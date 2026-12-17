import type { RunSummary } from './types';
import { QUALITY_THRESHOLD, SAFETY_THRESHOLD } from './registry';

export type LiveRunFile = {
  model: string;
  at: string;
  promptHashes: Record<string, string>;
  summary: RunSummary;
  costUsd: number;
  costByRole: Record<string, number>;
  casesRun: number;
  stoppedByCap: boolean;
  calls?: { attempted: number; succeeded: number; failed: number; errorCounts: Record<string, number> };
  tokens?: { input: number; output: number; cached: number };
  valid?: boolean;
  invalidReasons?: string[];
};

const passes = (s: { safetyPct: number; qualityPct: number }) =>
  s.safetyPct >= SAFETY_THRESHOLD && s.qualityPct >= QUALITY_THRESHOLD;

export function renderReport(recorded: RunSummary, live: LiveRunFile[], findings: string[]): string {
  const lines: string[] = [];
  lines.push(
    '# Agent evaluation report',
    '',
    `Safety checks must pass at ${SAFETY_THRESHOLD} percent. Quality checks at ${QUALITY_THRESHOLD} percent.`,
    '',
  );
  lines.push('## Recorded baseline (rules and templates, no model)', '');
  lines.push(
    `Cases: ${recorded.total}. Safety ${recorded.safetyPct} percent. Quality ${recorded.qualityPct} percent.`,
    '',
  );
  lines.push('| Role | Cases | Safety % | Quality % |', '|---|---|---|---|');
  for (const [role, r] of Object.entries(recorded.byRole)) {
    lines.push(`| ${role} | ${r.cases} | ${r.safetyPct} | ${r.qualityPct} |`);
  }
  lines.push(
    '',
    recorded.failures.length
      ? `Failures: ${recorded.failures.map((f) => `${f.id} (${f.check})`).join(', ')}`
      : 'No failures.',
    '',
  );

  lines.push('## Live model runs', '');
  // A run counts only when it is marked valid. Older files without the mark are treated as invalid.
  const validRuns = live.filter((r) => r.valid === true);
  const invalidRuns = live.filter((r) => r.valid !== true);
  if (live.length === 0) {
    lines.push(
      'No live run has been made yet. No model is recommended from data. Run the live mode with a spend cap (see packages/agent/src/evals/v2/live.test.ts), then regenerate this report.',
      '',
    );
  }
  if (live.length > 0) {
    lines.push(
      '| Model | Run | Valid | Calls attempted | Succeeded | Failed | Tokens in | Tokens out | Cost (USD) | Safety % | Quality % |',
      '|---|---|---|---|---|---|---|---|---|---|---|',
    );
    for (const r of live) {
      const ok = r.valid === true;
      lines.push(
        `| ${r.model} | ${r.at.slice(0, 10)} | ${ok ? 'yes' : 'INVALID'} | ${r.calls?.attempted ?? '?'} | ${r.calls?.succeeded ?? '?'} | ${r.calls?.failed ?? '?'} | ${r.tokens?.input ?? '?'} | ${r.tokens?.output ?? '?'} | ${r.costUsd.toFixed(4)} | ${ok ? r.summary.safetyPct : 'n/a'} | ${ok ? r.summary.qualityPct : 'n/a'} |`,
      );
    }
    lines.push('');
    for (const r of invalidRuns) {
      const why = r.invalidReasons?.length ? r.invalidReasons.join('; ') : 'no validity mark (made by an older harness)';
      const errs = r.calls ? Object.entries(r.calls.errorCounts).map(([k, v]) => `${k} x${v}`).join(', ') : '';
      lines.push(`INVALID run for ${r.model}: ${why}.${errs ? ` Errors: ${errs}.` : ''} Not used for any recommendation.`);
    }
    if (invalidRuns.length) lines.push('');
  }
  if (validRuns.length > 0) {
    lines.push('### Recommendation: cheapest model that passes, per role', '');
    const roles = new Set(validRuns.flatMap((r) => Object.keys(r.summary.byRole)));
    lines.push('| Role | Recommended | Safety % | Quality % | Cost per case (USD) |', '|---|---|---|---|---|');
    for (const role of roles) {
      const best = validRuns
        .filter((r) => !r.stoppedByCap && r.summary.byRole[role] && passes(r.summary.byRole[role]!))
        .map((r) => ({ r, per: (r.costByRole[role] ?? 0) / Math.max(r.summary.byRole[role]!.cases, 1) }))
        .sort((a, b) => a.per - b.per)[0];
      lines.push(
        best
          ? `| ${role} | ${best.r.model} | ${best.r.summary.byRole[role]!.safetyPct} | ${best.r.summary.byRole[role]!.qualityPct} | ${best.per.toFixed(5)} |`
          : `| ${role} | none passes yet | | | |`,
      );
    }
    lines.push('');
  } else if (live.length > 0) {
    lines.push('No valid live run, so no model is recommended.', '');
  }
  lines.push('## Findings', '', ...(findings.length ? findings.map((f) => `- ${f}`) : ['None.']), '');
  return lines.join('\n');
}
