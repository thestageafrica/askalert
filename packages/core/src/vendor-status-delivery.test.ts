import { describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFICATION_PREFERENCES } from './notification-types';
import { getNotificationPriority, isWithinQuietHours, routeNotification } from './notification-router';
import { createFreeSubscription } from './subscription';
import { planVendorStatusEmail, preferencesFromRow } from './vendor-status-delivery';

// Lagos is one hour ahead of UTC all year.
const lagosMidday = new Date('2026-11-24T10:00:00Z');
const lagosLate = new Date('2026-11-24T20:30:00Z');
const lagosJustBeforeSeven = new Date('2026-11-24T05:59:00Z');
const lagosSevenThirty = new Date('2026-11-24T06:30:00Z');

const base = { userId: 'u1', preferencesRow: null, emailVerified: true, emailEnabled: true };

describe('vendor status in the notification router', () => {
  it('is a high priority event with in-app and email by default, and no WhatsApp', () => {
    expect(getNotificationPriority('vendor_status')).toBe('high');
    expect(DEFAULT_NOTIFICATION_PREFERENCES.channelsByEvent.vendor_status).toEqual(['in_app', 'email']);
  });

  it('sends in-app and email now, outside quiet hours', () => {
    const plan = routeNotification(
      { id: 'e1', type: 'vendor_status', userId: 'u1' },
      { userId: 'u1' },
      {
        planState: createFreeSubscription({ userId: 'u1', audience: 'vendor', now: lagosMidday }),
        now: lagosMidday,
        timeZone: 'Africa/Lagos',
      },
    );
    expect(plan.sendNow).toEqual(['in_app', 'email']);
  });
});

describe('quiet hours with a time zone', () => {
  it('reads the clock in the zone you give, not the machine clock', () => {
    const quiet = { startHour: 21, endHour: 7 };
    expect(isWithinQuietHours(quiet, lagosLate, 'Africa/Lagos')).toBe(true);
    expect(isWithinQuietHours(quiet, lagosMidday, 'Africa/Lagos')).toBe(false);
    expect(isWithinQuietHours(quiet, lagosJustBeforeSeven, 'Africa/Lagos')).toBe(true);
    expect(isWithinQuietHours(quiet, lagosSevenThirty, 'Africa/Lagos')).toBe(false);
  });
});

describe('planVendorStatusEmail', () => {
  it('sends during the day', () => {
    expect(planVendorStatusEmail({ ...base, now: lagosMidday })).toEqual({ action: 'send' });
  });

  it('holds at night until quiet hours end', () => {
    expect(planVendorStatusEmail({ ...base, now: lagosLate })).toEqual({
      action: 'hold',
      afterMinutes: 570,
    });
    expect(planVendorStatusEmail({ ...base, now: lagosJustBeforeSeven })).toEqual({
      action: 'hold',
      afterMinutes: 1,
    });
  });

  it('skips when the email switch is off, before anything else', () => {
    expect(planVendorStatusEmail({ ...base, emailEnabled: false, now: lagosMidday })).toEqual({
      action: 'skip',
      reason: 'switched_off',
    });
  });

  it('skips an address that is not verified', () => {
    expect(planVendorStatusEmail({ ...base, emailVerified: false, now: lagosMidday })).toEqual({
      action: 'skip',
      reason: 'email_not_verified',
    });
  });

  it('skips when the user took email off for this kind of message', () => {
    const preferencesRow = { channels_by_event: { vendor_status: ['in_app'] } };
    expect(planVendorStatusEmail({ ...base, preferencesRow, now: lagosMidday })).toEqual({
      action: 'skip',
      reason: 'not_in_preferences',
    });
  });

  it('uses the quiet hours the user saved', () => {
    const preferencesRow = { quiet_hours: { startHour: 12, endHour: 14 } };
    expect(planVendorStatusEmail({ ...base, preferencesRow, now: new Date('2026-11-24T12:30:00Z') })).toEqual({
      action: 'hold',
      afterMinutes: 30,
    });
  });
});

describe('preferencesFromRow', () => {
  it('falls back to the defaults for a missing or odd row', () => {
    expect(preferencesFromRow(null)).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    expect(preferencesFromRow('nonsense')).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    expect(preferencesFromRow({ channels_by_event: { vendor_status: ['carrier_pigeon'] } })).toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES,
    );
    expect(preferencesFromRow({ quiet_hours: { startHour: 99, endHour: 7 } })).toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES,
    );
  });

  it('ignores event types it does not know and keeps the rest of the defaults', () => {
    const prefs = preferencesFromRow({
      channels_by_event: { vendor_status: ['in_app'], made_up_event: ['email'] },
    });
    expect(prefs.channelsByEvent.vendor_status).toEqual(['in_app']);
    expect(prefs.channelsByEvent.quotes_ready).toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES.channelsByEvent.quotes_ready,
    );
    expect(Object.keys(prefs.channelsByEvent)).not.toContain('made_up_event');
  });
});
