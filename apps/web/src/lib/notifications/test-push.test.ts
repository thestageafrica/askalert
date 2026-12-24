import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AskAlertSupabase } from '@askalert/db';
import { deviceSubscriptionStatus, sendTestPush, testPushMessage, type TestPushResult } from './prefs';
import { deliverToSubscriptions, type DeliverDeps, type PushSubscriptionRow } from '../../../../../supabase/functions/send-push/deliver';
import { refusalFromBegin, resultFromSend } from '../../../../../supabase/functions/send-test-push/result';

const result = (over: Partial<TestPushResult>): TestPushResult => ({
  ok: false, reason: 'send_failed', tried: 0, accepted: 0, failed: 0, removed: 0, errorCodes: {}, retryAfterSeconds: null, ...over,
});
const clientReturning = (data: unknown) => ({ functions: { invoke: async () => ({ data, error: null }) } }) as unknown as AskAlertSupabase;

describe('test push: what the page says', () => {
  it('says "Sent to N of M devices" only when at least one send was accepted', () => {
    expect(testPushMessage(result({ ok: true, reason: 'sent', tried: 3, accepted: 2, failed: 1 }))).toEqual({
      tone: 'ok', text: 'Sent to 2 of 3 devices. 1 could not be reached.',
    });
    expect(testPushMessage(result({ ok: true, reason: 'sent', tried: 1, accepted: 1 })).text).toBe('Sent to 1 of 1 device.');
  });

  it('never says sent when nothing was accepted, even if ok is claimed', () => {
    const lie = testPushMessage(result({ ok: true, reason: 'sent', tried: 2, accepted: 0, failed: 2, errorCodes: { '500': 2 } }));
    expect(lie.tone).toBe('problem');
    expect(lie.text).not.toMatch(/^Sent/);
    expect(lie.text).toContain('code 500');
  });

  it('gives the specific reason for each refusal', () => {
    expect(testPushMessage(result({ reason: 'push_off' })).text).toContain('Push is switched off');
    expect(testPushMessage(result({ reason: 'no_subscription' })).text).toContain('No device is subscribed');
    expect(testPushMessage(result({ reason: 'too_soon', retryAfterSeconds: 12 })).text).toBe('Please wait 12 seconds before sending another test.');
    expect(testPushMessage(result({ reason: 'hourly_limit', retryAfterSeconds: 1500 })).text).toBe('You have sent 10 tests this hour. Try again in 25 minutes.');
    expect(testPushMessage(result({ reason: 'send_failed', tried: 1, failed: 1, errorCodes: { '410': 1 } })).text).toContain('did not accept');
    for (const reason of ['push_off', 'no_subscription', 'too_soon', 'hourly_limit', 'send_failed', 'not_signed_in'] as const) {
      expect(testPushMessage(result({ reason, retryAfterSeconds: 5 })).text).not.toMatch(/escrow|\bhold\b|\bheld\b|paystack/i);
    }
  });

  it('sendTestPush trusts only a readable answer with an accepted send', async () => {
    expect((await sendTestPush(clientReturning(result({ ok: true, reason: 'sent', tried: 2, accepted: 1 })), 'buyer')).ok).toBe(true);
    expect((await sendTestPush(clientReturning(result({ ok: true, reason: 'sent', tried: 2, accepted: 0 })), 'buyer')).ok).toBe(false);
    expect((await sendTestPush(clientReturning({ ok: true }), 'buyer')).reason).toBe('send_failed');
    expect((await sendTestPush(clientReturning(null), 'vendor')).ok).toBe(false);
    const throwing = { functions: { invoke: async () => { throw new Error('network'); } } } as unknown as AskAlertSupabase;
    expect((await sendTestPush(throwing, 'buyer')).ok).toBe(false);
  });

  it('this device is subscribed only when its own endpoint is among the saved ones', () => {
    expect(deviceSubscriptionStatus('https://p/1', ['https://p/2', 'https://p/1'])).toBe('subscribed');
    expect(deviceSubscriptionStatus('https://p/1', ['https://p/2'])).toBe('not_subscribed');
    expect(deviceSubscriptionStatus(null, ['https://p/2'])).toBe('not_subscribed');
    expect(deviceSubscriptionStatus('https://p/1', [])).toBe('not_subscribed');
  });
});

/** A simulated push service: each endpoint answers accepted, or throws the way web-push does (with a statusCode). */
function simulate(answers: Record<string, number | 'ok' | 'network'>) {
  const calls = { removed: [] as string[], sent: [] as string[], failed: [] as Array<[string, number]>, tried: [] as string[] };
  const deps: DeliverDeps = {
    send: async (sub) => {
      calls.tried.push(sub.endpoint);
      const answer = answers[sub.endpoint];
      if (answer === 'ok') return undefined;
      if (answer === 'network') throw new Error('socket hang up');
      throw Object.assign(new Error('push service refused'), { statusCode: answer });
    },
    markSent: async (id) => { calls.sent.push(id); },
    removeGone: async (id) => { calls.removed.push(id); },
    markFailed: async (id, n) => { calls.failed.push([id, n]); },
  };
  return { deps, calls };
}
const row = (id: string, failed = 0): PushSubscriptionRow => ({ id, endpoint: `https://push.test/${id}`, keys: { p256dh: 'k', auth: 'a' }, failed_count: failed });

describe('test push: the real send path with a simulated push service', () => {
  it('accepted: counted as sent and marked successful', async () => {
    const { deps, calls } = simulate({ 'https://push.test/a': 'ok' });
    const out = await deliverToSubscriptions([row('a')], '{}', deps);
    expect(out).toEqual({ sent: 1, removed: 0, failed: 0, subscriptionCount: 1, errorCodes: {}, devices: [{ id: 'a', outcome: 'sent' }] });
    expect(calls.sent).toEqual(['a']);
    expect(resultFromSend(200, out)).toMatchObject({ ok: true, reason: 'sent', tried: 1, accepted: 1 });
  });

  it('gone (404 and 410): the subscription row is removed, not retried, and the code is reported', async () => {
    const { deps, calls } = simulate({ 'https://push.test/a': 410, 'https://push.test/b': 404, 'https://push.test/c': 'ok' });
    const out = await deliverToSubscriptions([row('a'), row('b'), row('c')], '{}', deps);
    expect(calls.removed).toEqual(['a', 'b']);
    expect(calls.failed).toEqual([]);
    expect(out).toMatchObject({ sent: 1, removed: 2, failed: 0, subscriptionCount: 3, errorCodes: { '410': 1, '404': 1 } });
    expect(resultFromSend(200, out)).toMatchObject({ ok: true, tried: 3, accepted: 1, removed: 2 });
    expect(testPushMessage({ ...resultFromSend(200, out) }).text).toBe('Sent to 1 of 3 devices. 2 could not be reached.');
  });

  it('error: the failure count goes up, the row stays, and nothing is reported as sent', async () => {
    const { deps, calls } = simulate({ 'https://push.test/a': 500, 'https://push.test/b': 'network' });
    const out = await deliverToSubscriptions([row('a', 2), row('b')], '{}', deps);
    expect(calls.removed).toEqual([]);
    expect(calls.failed).toEqual([['a', 3], ['b', 1]]);
    expect(out).toMatchObject({ sent: 0, failed: 2, errorCodes: { '500': 1, no_status: 1 } });
    const told = resultFromSend(200, out);
    expect(told).toMatchObject({ ok: false, reason: 'send_failed', accepted: 0 });
    expect(testPushMessage(told).text).not.toMatch(/^Sent/);
  });

  it('a subscription with no keys is a failure, never a send', async () => {
    const { deps, calls } = simulate({});
    const out = await deliverToSubscriptions([{ ...row('a'), keys: {} }], '{}', deps);
    expect(calls.tried).toEqual([]);
    expect(out).toMatchObject({ sent: 0, failed: 1, errorCodes: { bad_keys: 1 } });
  });

  it('send-push answering with an error, or the database refusing, is never ok', () => {
    expect(resultFromSend(500, { error: 'vapid_not_configured' })).toMatchObject({ ok: false, reason: 'send_failed', errorCodes: { vapid_not_configured: 1 } });
    expect(resultFromSend(0, null)).toMatchObject({ ok: false, errorCodes: { http_0: 1 } });
    expect(resultFromSend(200, { ok: true, skipped: 'pref_off', sent: 0, subscriptionCount: 0 }).ok).toBe(false);
    expect(refusalFromBegin({ ok: false, reason: 'push_off' })).toMatchObject({ ok: false, reason: 'push_off' });
    expect(refusalFromBegin({ ok: false, reason: 'too_soon', retry_after_seconds: 9 })).toMatchObject({ reason: 'too_soon', retryAfterSeconds: 9 });
    expect(refusalFromBegin({ ok: false })).toMatchObject({ ok: false, reason: 'send_failed' });
    expect(refusalFromBegin({ ok: true, notification_id: 'n' })).toBeNull();
  });
});

describe('test push: the source uses the real path', () => {
  const root = join(__dirname, '..', '..', '..', '..', '..');
  const src = (p: string) => readFileSync(join(root, p), 'utf8');

  it('send-push runs its sends through the tested loop, and a 404 or 410 removes the row', () => {
    const index = src('supabase/functions/send-push/index.ts');
    expect(index).toContain('deliverToSubscriptions(');
    expect(index).toContain("from('push_subscriptions').delete()");
    expect(index).toContain('webpush.sendNotification(');
    expect(src('supabase/functions/send-push/deliver.ts')).toMatch(/status === 404 \|\| status === 410/);
  });

  it('the test function calls send-push over HTTP with the cron secret and waits for its answer, not pg_net', () => {
    const fn = src('supabase/functions/send-test-push/index.ts');
    expect(fn).toContain('/functions/v1/send-push');
    expect(fn).toContain('x-askalert-cron-secret');
    expect(fn).toContain('resultFromSend(res.status');
    expect(fn).toContain('notification_test_push_begin');
    expect(fn).not.toMatch(/pg_net|http_post/);
    expect(fn).not.toMatch(/console\.log\([^)]*(endpoint|email|phone)/i);
  });

  it('the page no longer calls the old function, and the new migration retires it', () => {
    expect(src('apps/web/src/lib/notifications/prefs.ts')).not.toContain('notification_send_test');
    expect(src('apps/web/src/lib/notifications/prefs.ts')).toContain("invoke('send-test-push'");
    expect(src('supabase/migrations/20261211000130_test_push_honest_send.sql')).toContain('revoke execute on function public.notification_send_test(text)');
  });
});
