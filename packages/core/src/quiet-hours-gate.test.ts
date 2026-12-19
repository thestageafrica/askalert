import { describe, expect, it } from 'vitest';
import { DEFAULT_QUIET_SWITCHES, isHeldByQuietHours } from './quiet-hours-gate';

// Lagos is UTC+1: 22:00 UTC = 23:00 Lagos (quiet), 10:00 UTC = 11:00 Lagos (not quiet).
const night = new Date('2026-12-15T22:00:00Z');
const day = new Date('2026-12-15T10:00:00Z');
const channels = ['whatsapp', 'push', 'email'] as const;

describe('isHeldByQuietHours', () => {
  it('holds each channel at night when its switch is on, and sends in the day', () => {
    for (const channel of channels) {
      expect(isHeldByQuietHours({ channel, switches: DEFAULT_QUIET_SWITCHES, now: night })).toBe(true);
      expect(isHeldByQuietHours({ channel, switches: DEFAULT_QUIET_SWITCHES, now: day })).toBe(false);
    }
  });

  it('each channel switch works on its own', () => {
    for (const off of channels) {
      const switches = { ...DEFAULT_QUIET_SWITCHES, [off]: false };
      for (const channel of channels) {
        expect(isHeldByQuietHours({ channel, switches, now: night }), `${off} off, ${channel}`).toBe(channel !== off);
      }
    }
  });

  it('a switch that is off holds nobody at any hour, whatever the person chose', () => {
    for (let h = 0; h < 24; h += 1) {
      const now = new Date(Date.UTC(2026, 11, 15, h, 30));
      expect(isHeldByQuietHours({ channel: 'push', switches: { push: false }, quietHours: { startHour: 0, endHour: 23 }, now })).toBe(false);
    }
  });

  it('a missing, null or odd switch value counts as on (today is the default)', () => {
    expect(isHeldByQuietHours({ channel: 'email', switches: null, now: night })).toBe(true);
    expect(isHeldByQuietHours({ channel: 'email', switches: {}, now: night })).toBe(true);
    expect(isHeldByQuietHours({ channel: 'email', switches: { email: 'false' as unknown as boolean }, now: night })).toBe(true);
  });

  it('an exempt notice is sent while the switch is on', () => {
    expect(isHeldByQuietHours({ channel: 'whatsapp', switches: DEFAULT_QUIET_SWITCHES, now: night, exempt: true })).toBe(false);
  });

  it("the person's own hours are honoured while the switch is on", () => {
    const hours = { startHour: 22, endHour: 6 };
    // 23:00 Lagos is inside 22 to 6; 21:30 Lagos is not (their window starts at 22); the default 21 to 7 would hold both.
    expect(isHeldByQuietHours({ channel: 'push', switches: DEFAULT_QUIET_SWITCHES, quietHours: hours, now: night })).toBe(true);
    expect(isHeldByQuietHours({ channel: 'push', switches: DEFAULT_QUIET_SWITCHES, quietHours: hours, now: new Date('2026-12-15T20:30:00Z') })).toBe(false);
    expect(isHeldByQuietHours({ channel: 'push', switches: DEFAULT_QUIET_SWITCHES, now: new Date('2026-12-15T20:30:00Z') })).toBe(true);
  });

  it('odd person hours fall back to 21:00 to 07:00', () => {
    expect(isHeldByQuietHours({ channel: 'push', quietHours: { startHour: 'x', endHour: 99 }, now: night })).toBe(true);
    expect(isHeldByQuietHours({ channel: 'push', quietHours: { startHour: 'x', endHour: 99 }, now: day })).toBe(false);
  });
});
