import { describe, expect, it, vi } from 'vitest';
import type { AskAlertSupabase } from '@askalert/db';
import { linkProblem, rpcAfterLinkCheck } from './link-check';
import { describeCheckoutFailure } from './checkout-start';

const ID = '11111111-2222-4333-8444-555555555555';
const refused = { data: null, error: { message: `link_check_needed:${ID}` } };
const done = { data: { payment_id: 'new' }, error: null };
const answer = (code?: string) => (code ? { data: null, error: { context: new Response(JSON.stringify({ code }), { status: 409 }) } } : { data: { ok: true }, error: null });

function client(replies: unknown[], check: unknown) {
  const rpc = vi.fn(async () => replies.shift());
  const invoke = vi.fn(async () => check);
  return { rpc, invoke, client: { rpc, functions: { invoke } } as unknown as AskAlertSupabase };
}

describe('rpcAfterLinkCheck', () => {
  it('sends an ordinary change once and asks nothing', async () => {
    const c = client([done], answer());
    expect(await rpcAfterLinkCheck(c.client, 'create_booking_payment', {})).toEqual(done);
    expect(c.invoke).not.toHaveBeenCalled();
  });

  it('has the old page closed, then sends the same change again', async () => {
    const c = client([refused, done], answer());
    expect(await rpcAfterLinkCheck(c.client, 'create_booking_payment', { a: 1 })).toEqual(done);
    expect(c.invoke).toHaveBeenCalledWith('check-payment-link', { method: 'POST', body: { payment_id: ID } });
    expect(c.rpc).toHaveBeenNthCalledWith(2, 'create_booking_payment', { a: 1 });
  });

  it.each(['link_already_paid', 'link_paid_late', 'link_opening', 'link_check_unreachable'])('%s: nothing is sent again', async (code) => {
    const c = client([refused, done], answer(code));
    expect((await rpcAfterLinkCheck(c.client, 'x', {})).error?.message).toBe(code);
    expect(c.rpc).toHaveBeenCalledTimes(1);
    expect(linkProblem(code)?.text).toBe(describeCheckoutFailure(code).text);
  });

  it('no usable answer counts as unreachable, and it never goes round for ever', async () => {
    const lost = client([refused], { data: null, error: new Error('Failed to send a request') });
    expect((await rpcAfterLinkCheck(lost.client, 'x', {})).error?.message).toBe('link_check_unreachable');
    const stuck = client([refused, refused, refused, refused, done], answer());
    expect((await rpcAfterLinkCheck(stuck.client, 'x', {})).error?.message).toBe('link_check_unreachable');
  });

  it('says it is about something else when it is', () => {
    expect(linkProblem('wrong_stage')).toBeNull();
  });
});
