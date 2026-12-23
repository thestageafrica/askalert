import { describe, expect, it } from 'vitest';
import { parseFreeTextRequest } from './free-text';
import { parseVendorQuoteReply } from './quote-parse';

describe('conversation price readers use the one reader', () => {
  it('quote replies', () => {
    expect(parseVendorQuoteReply('45,000 total')).toMatchObject({ ok: true, amountMinor: 4_500_000 });
    expect(parseVendorQuoteReply('45k or 60k').ok).toBe(false);
  });
  it('budgets', () => {
    expect(parseFreeTextRequest('budget 1.5 million').draftPatch.budgetMaxMinor).toBe(150_000_000);
    expect(parseFreeTextRequest('budget is N45,000').draftPatch.budgetMaxMinor).toBe(4_500_000);
    expect(parseFreeTextRequest('budget 45k or 60k').draftPatch.budgetMaxMinor).toBeUndefined();
  });
});
