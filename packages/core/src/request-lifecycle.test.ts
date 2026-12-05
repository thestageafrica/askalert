import { describe, expect, it } from 'vitest';
import { missionStatusSchema } from './mission-state';
import {
  REQUEST_LIFECYCLE_STATES,
  REQUEST_LIFECYCLE_TRANSITIONS,
  canTransitionRequest,
  lifecycleFromMissionStatus,
} from './request-lifecycle';

describe('request lifecycle', () => {
  it('has one table entry for every state, and only real states as targets', () => {
    expect(Object.keys(REQUEST_LIFECYCLE_TRANSITIONS).sort()).toEqual([...REQUEST_LIFECYCLE_STATES].sort());
    for (const targets of Object.values(REQUEST_LIFECYCLE_TRANSITIONS)) {
      for (const target of targets) {
        expect(REQUEST_LIFECYCLE_STATES).toContain(target);
      }
    }
  });

  it('lets a request move forward through the buyer journey', () => {
    expect(canTransitionRequest('SUBMITTED', 'MATCHING')).toBe(true);
    expect(canTransitionRequest('MATCHING', 'OUTREACH')).toBe(true);
    expect(canTransitionRequest('SHORTLISTED', 'BOOKED')).toBe(true);
    expect(canTransitionRequest('BOOKED', 'IN_PROGRESS')).toBe(true);
    expect(canTransitionRequest('IN_PROGRESS', 'COMPLETED')).toBe(true);
    expect(canTransitionRequest('COMPLETED', 'CLOSED')).toBe(true);
  });

  it('refuses skips and moves out of closed states', () => {
    expect(canTransitionRequest('SUBMITTED', 'BOOKED')).toBe(false);
    expect(canTransitionRequest('MATCHING', 'COMPLETED')).toBe(false);
    expect(canTransitionRequest('CANCELLED', 'MATCHING')).toBe(false);
    expect(canTransitionRequest('CLOSED', 'CANCELLED')).toBe(false);
    expect(canTransitionRequest('EXPIRED', 'MATCHING')).toBe(false);
  });

  it('lets an admin pull any open request into NEEDS_ADMIN and back out', () => {
    expect(canTransitionRequest('SUBMITTED', 'NEEDS_ADMIN')).toBe(true);
    expect(canTransitionRequest('NEEDS_ADMIN', 'MATCHING')).toBe(true);
    expect(canTransitionRequest('NEEDS_ADMIN', 'DRAFT')).toBe(false);
  });

  it('maps every mission status to a lifecycle state', () => {
    for (const status of missionStatusSchema.options) {
      expect(REQUEST_LIFECYCLE_STATES).toContain(lifecycleFromMissionStatus(status));
    }
    expect(lifecycleFromMissionStatus('SEARCHING')).toBe('MATCHING');
    expect(lifecycleFromMissionStatus('AWAITING_USER')).toBe('AWAITING_BUYER');
  });
});
