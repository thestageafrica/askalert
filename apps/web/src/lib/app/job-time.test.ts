import { describe, expect, it } from 'vitest';
import { formatElapsed } from './job-time';

describe('formatElapsed', () => {
  it('reads as a person would say it', () => {
    expect(formatElapsed(-5_000)).toBe('Just started');
    expect(formatElapsed(59_000)).toBe('Just started');
    expect(formatElapsed(45 * 60_000)).toBe('45 min');
    expect(formatElapsed(125 * 60_000)).toBe('2 h 5 min');
    expect(formatElapsed(27 * 3_600_000)).toBe('1 day 3 h');
  });
});
