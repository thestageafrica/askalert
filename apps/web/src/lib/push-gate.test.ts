import { describe, expect, it } from 'vitest';
import {
  PUSH_MAX_AGE_MINUTES,
  ageInMinutes,
  classifyPushResponse,
  decidePush,
  pushCounts,
  type PushGateInput,
} from '../../../../supabase/functions/_shared/push-gate';

const base: PushGateInput = {
  prefAllowed: true, locked: false, eventsEnabled: true, ageMinutes: 1, throttled: false,
  quietHeld: false, minutesUntilQuietEnd: 90, hasNotification: true, configured: true,
};
const d = (over: Partial<PushGateInput>) => decidePush({ ...base, ...over });

describe('the shared push gate', () => {
  it('sends when nothing stops it', () => {
    expect(d({})).toEqual({ action: 'send' });
  });
  it('stops in order: pref_off, expired, push_events_off, throttled, then holds, then missing notice and config', () => {
    expect(d({ prefAllowed: false, ageMinutes: 9999, throttled: true, quietHeld: true })).toEqual({ action: 'skip', reason: 'pref_off' });
    expect(d({ ageMinutes: PUSH_MAX_AGE_MINUTES + 1, eventsEnabled: false, quietHeld: true })).toEqual({ action: 'skip', reason: 'expired' });
    expect(d({ eventsEnabled: false, throttled: true })).toEqual({ action: 'skip', reason: 'push_events_off' });
    expect(d({ throttled: true, quietHeld: true })).toEqual({ action: 'skip', reason: 'throttled' });
    expect(d({ quietHeld: true })).toEqual({ action: 'hold', reason: 'quiet_hours', minutes: 90 });
    expect(d({ hasNotification: false })).toEqual({ action: 'skip', reason: 'no_notification' });
    expect(d({ configured: false })).toEqual({ action: 'skip', reason: 'push_not_configured' });
  });
  it('a push exactly 12 hours old still goes; one minute over expires, even inside quiet hours', () => {
    expect(d({ ageMinutes: PUSH_MAX_AGE_MINUTES })).toEqual({ action: 'send' });
    expect(d({ ageMinutes: PUSH_MAX_AGE_MINUTES + 1, quietHeld: true })).toEqual({ action: 'skip', reason: 'expired' });
  });
  it('the kill switch stops everything except locked events', () => {
    expect(d({ eventsEnabled: false, locked: true })).toEqual({ action: 'send' });
    expect(d({ eventsEnabled: false })).toEqual({ action: 'skip', reason: 'push_events_off' });
  });
  it('reads the age of a row, and an unreadable age never expires a push', () => {
    expect(ageInMinutes('2026-12-22T10:00:00Z', Date.parse('2026-12-22T11:30:00Z'))).toBe(90);
    expect(ageInMinutes(undefined)).toBeNull();
    expect(ageInMinutes('nonsense')).toBeNull();
    expect(d({ ageMinutes: ageInMinutes('nonsense') })).toEqual({ action: 'send' });
  });
  it('gives each send-push answer its own reason', () => {
    expect(classifyPushResponse(200, { sent: 1 })).toEqual({ kind: 'sent' });
    expect(classifyPushResponse(200, { skipped: 'pref_off', sent: 0 })).toEqual({ kind: 'skip', reason: 'pref_off' });
    expect(classifyPushResponse(200, { sent: 0, failed: 0, subscriptionCount: 0 })).toEqual({ kind: 'skip', reason: 'no_subscription' });
    expect(classifyPushResponse(200, { sent: 0, failed: 0, removed: 2, subscriptionCount: 2 })).toEqual({ kind: 'skip', reason: 'subscription_removed' });
    expect(classifyPushResponse(200, { sent: 0, failed: 1, subscriptionCount: 1 })).toEqual({ kind: 'retry', reason: 'push_delivery_failed' });
    expect(classifyPushResponse(500, { error: 'vapid_not_configured' })).toMatchObject({ kind: 'server_error', code: 'vapid_not_configured' });
  });
  it('keeps counts as numbers only', () => {
    expect(pushCounts({ sent: 2, failed: 1, removed: 3, endpoint: 'x' })).toEqual({ sent: 2, failed: 1, removed: 3 });
    expect(pushCounts(null)).toEqual({ sent: 0, failed: 0, removed: 0 });
  });
});
