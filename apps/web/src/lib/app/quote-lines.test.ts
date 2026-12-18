import { describe, expect, it } from 'vitest';
import { DEFAULT_VALID_HOURS, inspectionBreakdown, jobPriceBreakdown, readBreakdownLines, readValidHours } from './quote-lines';

describe('quote lines: one shape for every web quote', () => {
  it('a single price is one line, and the breakdown carries lines and validity only', () => {
    const items = [{ name: 'Job price', amount_minor: 4_500_000 }];
    expect(jobPriceBreakdown(items, 48)).toEqual({ lines: items, validHours: 48 });
  });

  it('an inspection offer carries the visit time and validity, never lines', () => {
    const breakdown = inspectionBreakdown('2026-12-20T09:00:00.000Z', 48);
    expect(breakdown).toEqual({ visitAt: '2026-12-20T09:00:00.000Z', validHours: 48 });
    expect(readBreakdownLines(breakdown)).toEqual([]);
  });

  it('validity defaults to 48 hours and must be whole hours within 30 days', () => {
    expect(readValidHours('')).toEqual({ ok: true, hours: DEFAULT_VALID_HOURS });
    expect(readValidHours('72')).toEqual({ ok: true, hours: 72 });
    expect(readValidHours('0').ok).toBe(false);
    expect(readValidHours('721').ok).toBe(false);
    expect(readValidHours('1.5').ok).toBe(false);
  });

  it('quotes sent before this change still display', () => {
    // WhatsApp or older single price: nothing to itemise.
    expect(readBreakdownLines({})).toEqual([]);
    expect(readBreakdownLines(null)).toEqual([]);
    // The old itemised form stored label -> amount.
    expect(readBreakdownLines({ Labour: 1_500_000, Materials: 250_000 })).toEqual([
      { name: 'Labour', amount_minor: 1_500_000 },
      { name: 'Materials', amount_minor: 250_000 },
    ]);
    // The old inspection offer shape.
    expect(readBreakdownLines({ visitAt: '2026-12-20T09:00:00.000Z', slotLabel: 'Morning' })).toEqual([]);
  });

  it('ignores lines that are not a name with a whole positive amount', () => {
    expect(readBreakdownLines({ lines: [{ name: 'A', amount_minor: 100 }, { name: 'B', amount_minor: -5 }, { amount_minor: 3 }, { name: 'C', amount_minor: 1.5 }] })).toEqual([
      { name: 'A', amount_minor: 100 },
    ]);
  });
});

import { quoteTerms } from './quote-lines';

describe('terms carried through a web revision', () => {
  it('hands back only the four terms, never lines or validity', () => {
    expect(quoteTerms({ lines: [{ name: 'a', amount_minor: 1 }], validHours: 48, conditions: 'workmanship not', includesMaterials: true, includesTransport: false, earliestAvailability: 'tomorrow', other: 1 }))
      .toEqual({ conditions: 'workmanship not', includesMaterials: true, includesTransport: false, earliestAvailability: 'tomorrow' });
  });
  it('gives nothing for a quote with no terms', () => {
    expect(quoteTerms({})).toEqual({});
    expect(quoteTerms(null)).toEqual({});
    expect(quoteTerms({ conditions: '' })).toEqual({});
  });
});
