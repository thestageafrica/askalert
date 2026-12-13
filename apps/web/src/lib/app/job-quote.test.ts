import { describe, expect, it } from 'vitest';
import { parseNairaInput } from '@askalert/payments/browser';
import { quoteChanges, readQuoteRows } from './job-quote';

describe('itemised job price', () => {
  it('adds up typed rows in kobo and ignores empty ones', () => {
    const read = readQuoteRows(
      [{ name: 'Labour', amount: '15,000' }, { name: '', amount: '' }, { name: 'Gas', amount: '2500.50' }],
      parseNairaInput,
    );
    expect(read).toEqual({
      ok: true,
      items: [{ name: 'Labour', amount_minor: 1_500_000 }, { name: 'Gas', amount_minor: 250_050 }],
      total: 1_750_050,
    });
  });

  it('refuses a half-filled row and an empty form', () => {
    expect(readQuoteRows([{ name: 'Labour', amount: '' }], parseNairaInput).ok).toBe(false);
    expect(readQuoteRows([{ name: '', amount: '' }], parseNairaInput).ok).toBe(false);
  });

  it('lists what was added, removed and repriced', () => {
    expect(
      quoteChanges(
        [{ name: 'Labour', amount_minor: 100 }, { name: 'Pipe', amount_minor: 50 }, { name: 'Tape', amount_minor: 5 }],
        [{ name: 'labour', amount_minor: 80 }, { name: 'Tape', amount_minor: 5 }, { name: 'Valve', amount_minor: 30 }],
      ),
    ).toEqual([
      { kind: 'price', name: 'labour', from_minor: 100, amount_minor: 80 },
      { kind: 'added', name: 'Valve', amount_minor: 30 },
      { kind: 'removed', name: 'Pipe', amount_minor: 50 },
    ]);
  });
});
