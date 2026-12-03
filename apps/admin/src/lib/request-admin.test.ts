import { describe, expect, it } from 'vitest';
import { dateDaysAgo, requestStatusClass, waitingText } from './request-admin';

describe('waitingText', () => {
  it('says nothing when the request is not waiting', () => {
    expect(waitingText(null)).toBeNull();
  });

  it('uses hours under two days and days after', () => {
    expect(waitingText(0)).toBe('Waiting under an hour');
    expect(waitingText(1)).toBe('Waiting 1 hour');
    expect(waitingText(30)).toBe('Waiting 30 hours');
    expect(waitingText(72)).toBe('Waiting 3 days');
  });
});

describe('requestStatusClass', () => {
  it('uses design tokens only', () => {
    for (const status of ['awaiting_user', 'outreach', 'cancelled', 'draft', 'unmet']) {
      expect(requestStatusClass(status)).not.toMatch(/#[0-9a-f]{3,6}/i);
    }
  });

  it('marks stopped requests in the danger colour', () => {
    expect(requestStatusClass('cancelled')).toContain('text-danger');
    expect(requestStatusClass('unmet')).toContain('text-danger');
  });
});

describe('dateDaysAgo', () => {
  it('follows the Lagos calendar day', () => {
    // 23:30 UTC on 10 March is already 11 March in Lagos.
    expect(dateDaysAgo(0, new Date('2026-03-10T23:30:00Z'))).toBe('2026-03-11');
    expect(dateDaysAgo(29, new Date('2026-03-10T12:00:00Z'))).toBe('2026-02-09');
  });
});
