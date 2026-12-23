import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import table from './money-read.cases.json';
import { readMoney, replaceAmounts } from './money-read';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('readMoney', () => {
  it.each(table.cases)('%j', (text, expected) => {
    const got = readMoney(String(text));
    expect(got.status === 'one' ? got.amountMinor : got.status).toBe(expected);
  });

  it('replaces only the amounts', () => {
    expect(replaceAmounts('45k on 12/12/2026', '[amount]')).toBe('[amount] on 12/12/2026');
  });

  it('every copy matches the source', () => {
    const read = (p: string) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n');
    const source = read('packages/core/src/money-read.ts');
    for (const copy of ['packages/agent/src/claude/money-read.ts', 'packages/conversation/src/money-read.ts']) {
      expect(read(copy).split('\n').slice(1).join('\n')).toBe(source);
    }
  });
});
