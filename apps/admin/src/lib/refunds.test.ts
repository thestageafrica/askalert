import { describe, expect, it } from 'vitest';
import { ageWords, checkProblem, failedResult, feeBoxHelp, refundQueueSchema, resultWords } from './refunds';

describe('refund words', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  it('says how old the oldest approval is', () => {
    expect(ageWords('2026-12-26T11:35:00Z', now)).toBe('25 min');
    expect(ageWords('2026-12-25T11:00:00Z', now)).toBe('25 h');
    expect(ageWords('2026-12-20T12:00:00Z', now)).toBe('6 days');
  });
  it('never calls an unclear answer a failure or a success', () => {
    expect(resultWords({ ok: false, code: 'no_clear_answer', state: 'sending' })).toContain('stays Sending');
    expect(resultWords({ ok: true, state: 'sending' })).toContain('not paid it out');
    expect(resultWords({ ok: false, code: 'send_failed', reason: 'provider_failed' })).toContain('Approved again');
  });
  it('says the real reason of a failed check', async () => {
    expect(resultWords({ ok: false, code: 'could_not_check', reason: 'http_401: Invalid authorization key', state: 'sending' })).toBe('Not checked. Flutterwave refused our key. Check that the key and the mode (test or live) belong together. (401: Invalid authorization key)');
    expect(checkProblem('number=http_400: Not Found | list=not_in_list')).toBe('By the refund number: Flutterwave does not find this refund. (400: Not Found) In the list of refunds: not there. Flutterwave gave us a refund number when it was sent, so look in the Flutterwave dashboard before doing anything else.');
    expect(checkProblem('number=http_401: Invalid key')).toContain('refused our key');
    expect(resultWords({ ok: true, code: 'not_found_at_provider', state: 'sending' })).toContain('It may never have been sent.');
    expect(checkProblem('timeout')).toContain('in time');
    expect(checkProblem('http_502')).toContain('(502)');
    expect(resultWords({ ok: true, state: 'sending', provider_status: 'processing' })).toContain('“processing”');
    const reply = (body: unknown) => ({ context: new Response(JSON.stringify(body), { status: 502 }) });
    expect((await failedResult(reply({ ok: false, code: 'could_not_check', reason: 'unreachable', state: 'sending' })))?.reason).toBe('unreachable');
    expect(await failedResult(reply('gateway'))).toBeNull();
    expect(await failedResult(new Error('lost'))).toBeNull();
  });
  it('explains the processing fee box with real figures when there are some', () => {
    const money = (n: number) => `₦${n / 100}`;
    expect(feeBoxHelp({ price_minor: 1000000, fee_minor: 22000, provider_cost_minor: 21500 }, money)).toContain('(about ₦215 on a ₦10000 payment). When not ticked, refunds return the price only. Applies to new payments.');
    expect(feeBoxHelp(null, money)).toContain('what the payment provider keeps. When not ticked');
  });
  it('reads a queue from a database before and after the change', () => {
    const row = { payment_id: 'p', payment_ref: 'R', amount_minor: 1, fee_minor: 0, approved_at: 'x', state: 'sending', attempt_id: 'a', sending_since: 'x', provider_status: null, can_release: false, last_failure: null };
    const queue = (more: object, one: object) => refundQueueSchema.safeParse({ include_processing_fee: true, check_after_minutes: 30, count: 1, oldest_approved_at: null, open: [{ ...row, ...one }], sent: [], ...more }).success;
    expect(queue({}, {})).toBe(true);
    expect(queue({ stale_hours: 24 }, { checked_at: 'x', last_error: 'timeout', stale: true })).toBe(true);
  });
});
