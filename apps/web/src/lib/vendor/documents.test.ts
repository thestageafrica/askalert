import { describe, expect, it } from 'vitest';
import { VENDOR_DOCUMENT_KINDS } from '@askalert/db';
import { documentKindLabel, maskAccountNumber, maskIdentityNumber } from './documents';

describe('vendor document labels and masks', () => {
  it('has a plain label for every kind', () => {
    for (const kind of VENDOR_DOCUMENT_KINDS) {
      expect(documentKindLabel(kind).length).toBeGreaterThan(2);
    }
  });

  it('masks account and identity numbers', () => {
    expect(maskAccountNumber('0123456789')).toBe('••••••6789');
    expect(maskIdentityNumber('12345678901')).toBe('•••••••8901');
    expect(maskIdentityNumber('')).toBe('—');
  });
});
