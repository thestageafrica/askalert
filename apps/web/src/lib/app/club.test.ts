import { describe, expect, it } from 'vitest';
import { accessSchema, clubMessage, clubSchema, MILESTONES } from './club';

describe('Ivy Club client', () => {
  it('reads the server shapes', () => {
    expect(accessSchema.parse({ import: true, export: false })).toEqual({ import: true, export: false });
    expect(clubSchema.parse({ side: 'import', headline: 'h', intro: 'i', join_fee_minor: 0, joined: false, level: null, interest: [] }).side).toBe('import');
  });
  it('turns server codes into plain words and has all seven steps', () => {
    expect(clubMessage('insufficient_credits')).toMatch(/not enough/);
    expect(clubMessage('boom')).toBe('That did not work. Please try again.');
    expect(Object.keys(MILESTONES)).toHaveLength(7);
  });
});
