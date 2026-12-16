import { describe, expect, it } from 'vitest';
import { waitingAge } from './support-admin';

const now = Date.parse('2026-12-16T12:00:00Z');

describe('waitingAge', () => {
  it('goes from calm to urgent as a case waits', () => {
    expect(waitingAge('2026-12-16T11:30:00Z', now)).toMatchObject({ label: 'Under 1 hour', tone: 'success' });
    expect(waitingAge('2026-12-16T02:00:00Z', now)).toMatchObject({ label: '10h', tone: 'warning' });
    expect(waitingAge('2026-12-14T08:00:00Z', now)).toMatchObject({ label: '2d 4h', tone: 'danger' });
  });
});
