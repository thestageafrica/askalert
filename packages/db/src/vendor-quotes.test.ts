import { describe, expect, it } from 'vitest';
import { vendorSendQuoteInputSchema } from './vendor-quotes';

describe('vendorSendQuoteInputSchema', () => {
  it('rejects negative amounts', () => {
    const parsed = vendorSendQuoteInputSchema.safeParse({
      leadId: '00000000-0000-4000-8000-000000000001',
      kind: 'custom',
      amountMinor: -1,
    });
    expect(parsed.success).toBe(false);
  });
});