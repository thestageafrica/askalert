import { describe, expect, it } from 'vitest';
import { matchProblem, mayPick } from './match';

const vendor = (hard: string[], soft: string[] = []) => ({ id: '1', name: 'A', hard, soft });

describe('who staff can pick', () => {
  it('never allows a vendor with a rule that cannot be set aside', () => {
    for (const rule of ['suspended', 'not_approved', 'blocked', 'documents_missing']) expect(mayPick(vendor([rule]), true, true)).toBe(false);
  });
  it('needs a tick for another area and for a related service', () => {
    expect(mayPick(vendor([], ['area']), false, true)).toBe(false);
    expect(mayPick(vendor([], ['area']), true, false)).toBe(true);
    expect(mayPick(vendor([], ['service']), true, false)).toBe(false);
    expect(mayPick(vendor([], ['other_category']), false, true)).toBe(true);
    expect(mayPick(vendor([], ['quiet_hours', 'allowance']), false, false)).toBe(true);
  });
  it('says which rule stopped a match', () => {
    expect(matchProblem('not_allowed: suspended')).toContain('Suspended');
    expect(matchProblem('something else')).toBeNull();
  });
});
