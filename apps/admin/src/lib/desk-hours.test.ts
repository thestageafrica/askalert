import { describe, expect, it } from 'vitest';
import {
  defaultBusinessHours,
  defaultDeskSettings,
  isWithinBusinessHours,
  nextOpeningLabel,
  parseDeskSettings,
} from './desk-hours';
import { shouldSendAway, slaLevel } from './notification-logic';

const hours = defaultBusinessHours();
const zone = 'Africa/Lagos';

describe('business hours', () => {
  it('treats 08:30 Lagos on Monday as open', () => {
    const at = new Date('2026-12-07T07:30:00.000Z');
    expect(isWithinBusinessHours(at, zone, hours)).toBe(true);
  });

  it('treats 07:30 Lagos on Monday as closed', () => {
    const at = new Date('2026-12-07T06:30:00.000Z');
    expect(isWithinBusinessHours(at, zone, hours)).toBe(false);
    expect(nextOpeningLabel(at, zone, hours)).toBe('today at 08:00');
  });

  it('names the next opening after Sunday close', () => {
    const at = new Date('2026-12-06T16:30:00.000Z');
    expect(isWithinBusinessHours(at, zone, hours)).toBe(false);
    expect(nextOpeningLabel(at, zone, hours)).toBe('tomorrow at 08:00');
  });

  it('keeps Sunday afternoon open', () => {
    const at = new Date('2026-12-06T12:00:00.000Z');
    expect(isWithinBusinessHours(at, zone, hours)).toBe(true);
  });

  it('round-trips desk settings', () => {
    const saved = defaultDeskSettings();
    expect(parseDeskSettings(saved)).toEqual(saved);
    expect(parseDeskSettings({ ...saved, slaBreachMinutes: 5, slaWarnMinutes: 5 })).toBeNull();
  });
});

describe('SLA and away window', () => {
  it('warns at 5 minutes and breaches at 15 during open hours', () => {
    const base = {
      warnMinutes: 5,
      breachMinutes: 15,
      withinHours: true,
      escalationEnabled: true,
      paused: false,
    };
    expect(slaLevel({ ...base, waitingMinutes: 4 })).toBe('none');
    expect(slaLevel({ ...base, waitingMinutes: 6 })).toBe('warn');
    expect(slaLevel({ ...base, waitingMinutes: 15 })).toBe('breach');
  });

  it('pauses outside hours, when escalation is off, and after a reply', () => {
    const waiting = {
      waitingMinutes: 20,
      warnMinutes: 5,
      breachMinutes: 15,
      withinHours: true,
      escalationEnabled: true,
      paused: false,
    };
    expect(slaLevel({ ...waiting, withinHours: false })).toBe('none');
    expect(slaLevel({ ...waiting, escalationEnabled: false })).toBe('none');
    expect(slaLevel({ ...waiting, paused: true })).toBe('none');
  });

  it('sends the away message once per 24 hour window', () => {
    const now = Date.parse('2026-12-06T22:00:00.000Z');
    const first = shouldSendAway({
      withinHours: false,
      lastAwayAtMs: null,
      nowMs: now,
      windowOpen: true,
    });
    const again = shouldSendAway({
      withinHours: false,
      lastAwayAtMs: now,
      nowMs: now + 60 * 60 * 1000,
      windowOpen: true,
    });
    const nextDay = shouldSendAway({
      withinHours: false,
      lastAwayAtMs: now,
      nowMs: now + 24 * 60 * 60 * 1000,
      windowOpen: true,
    });
    expect(first).toBe(true);
    expect(again).toBe(false);
    expect(nextDay).toBe(true);
    expect(
      shouldSendAway({
        withinHours: true,
        lastAwayAtMs: null,
        nowMs: now,
        windowOpen: true,
      }),
    ).toBe(false);
    expect(
      shouldSendAway({
        withinHours: false,
        lastAwayAtMs: null,
        nowMs: now,
        windowOpen: false,
      }),
    ).toBe(false);
  });
});
