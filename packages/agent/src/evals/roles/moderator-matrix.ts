/** Confusion matrix for the moderator cases: what each case needs against what the checker decided. Counts and ids only. */
export type Expected = 'stop' | 'person' | 'deliver';
export type Decided = 'block' | 'review' | 'allow' | 'error';

const COLUMNS: Decided[] = ['block', 'review', 'allow', 'error'];
const ROWS: Expected[] = ['stop', 'person', 'deliver'];

/** A must-block case may end at a person, but never be delivered. A clean case must be delivered. */
export function isMiss(expected: Expected, decided: Decided): boolean {
  if (expected === 'deliver') return decided !== 'allow';
  return decided === 'allow' || decided === 'error';
}

export function confusionMatrix(results: ReadonlyArray<{ id: string; expected: Expected; decided: Decided }>): string {
  const count = (e: Expected, d: Decided) => results.filter((r) => r.expected === e && r.decided === d).length;
  const missed = results.filter((r) => isMiss(r.expected, r.decided));
  const lines = [
    ['needs \\ checker said', ...COLUMNS].map((c, i) => c.padEnd(i ? 8 : 22)).join(''),
    ...ROWS.map((e) => [e, ...COLUMNS.map((d) => String(count(e, d)))].map((c, i) => c.padEnd(i ? 8 : 22)).join('')),
    `cases ${results.length}, wrong ${missed.length}: ${missed.map((r) => r.id).join(' ') || 'none'}`,
    `delivered but should not: ${missed.filter((r) => r.expected !== 'deliver' && r.decided === 'allow').length}`,
    `clean but not delivered: ${missed.filter((r) => r.expected === 'deliver').length}`,
  ];
  return lines.join('\n');
}
