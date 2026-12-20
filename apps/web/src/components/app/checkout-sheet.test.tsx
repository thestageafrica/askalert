import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = readFileSync(new URL('./checkout-sheet.tsx', import.meta.url), 'utf8');

describe('checkout sheet start handling', () => {
  it('never shows the generic sentence and has no setError left', () => {
    expect(src).not.toContain('Could not start checkout right now');
    expect(src).not.toContain('setError');
  });
  it('shows the failure words, a Continue payment button, and handles no session and no payment id', () => {
    expect(src).toContain("'Continue payment'");
    expect(src).toContain("describeCheckoutFailure('not_signed_in')");
    expect(src).toContain('NO_PAYMENT_FAILURE');
    expect(src).toContain('failure?.text');
  });
});
