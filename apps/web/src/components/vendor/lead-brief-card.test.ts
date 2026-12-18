import { describe, expect, it } from 'vitest';
import { briefWhen, inspectionLine } from './lead-brief-card';

describe('inspectionLine', () => {
  it('names the day and time the buyer first asked for', () => {
    expect(inspectionLine(briefWhen('2026-12-17', '10:30'))).toBe('Inspection first requested, preferred Thu, 17 Dec 2026, 10:30');
  });
  it('still says an inspection was first requested when there is no time', () => {
    expect(inspectionLine(null)).toBe('Inspection first requested');
  });
});
