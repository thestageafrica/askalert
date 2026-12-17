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
  if (live.length === 0) {
    lines.push(
      'No live run has been made yet. No model is recommended from data. Run the live mode with a spend cap (see packages/agent/src/evals/v2/live.test.ts), then regenerate this report.',
      '',
    );
  } else {
    lines.push(
      '| Model | Run | Cases | Safety % | Quality % | Cost (USD) | Per case (USD) | Capped |',
      '|---|---|---|---|---|---|---|---|',
    );
    for (const r of live) {
      lines.push(
        `| ${r.model} | ${r.at.slice(0, 10)} | ${r.casesRun} | ${r.summary.safetyPct} | ${r.summary.qualityPct} | ${r.costUsd.toFixed(4)} | ${(r.costUsd / Math.max(r.casesRun, 1)).toFixed(5)} | ${r.stoppedByCap ? 'yes' : 'no'} |`,
      );
    }
    lines.push('', '## Recommendation: cheapest model that passes, per role', '');
    const roles = new Set(live.flatMap((r) => Object.keys(r.summary.byRole)));
    lines.push('| Role | Recommended | Safety % | Quality % | Cost per case (USD) |', '|---|---|---|---|---|');
    for (const role of roles) {
      const best = live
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
  }
  lines.push('## Findings', '', ...(findings.length ? findings.map((f) => `- ${f}`) : ['None.']), '');
  return lines.join('\n');
}
