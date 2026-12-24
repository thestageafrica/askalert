import { describe, expect, it } from 'vitest';
import { MISTAKE_CATEGORIES, MISTAKE_THANKS, mistakeErrorText } from './mistake-report';

describe('report a mistake', () => {
  it('offers the five categories', () => {
    expect(MISTAKE_CATEGORIES.map((c) => c.value)).toEqual([
      'wrong_amount',
      'wrong_information',
      'inappropriate_message',
      'wrongly_blocked',
      'other',
    ]);
  });

  it('uses plain words', () => {
    expect(MISTAKE_THANKS).toBe('Thank you, we will review it.');
    expect(mistakeErrorText('rate_limited')).toContain('try again later');
    expect(mistakeErrorText('x')).toBe('Could not send the report. Please try again.');
  });
});
