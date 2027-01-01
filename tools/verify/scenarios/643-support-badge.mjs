/** Scenario 643: the number on the support button (migration 558). */
import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { rpc } from '../p44-fixtures.mjs';
import { person } from '../p45-fixtures.mjs';

export const title = 'The support button counts cases with a new reply, for the person they belong to, until they are opened';
export const ownDatabase = true;

const unread = (ctx, who, mode = 'buyer') => rpc(ctx, who, 'select public.my_support_unread($1) as r', [mode]);

export const tests = [{
  name: 'a staff reply adds one, reading it takes it away, and nobody else sees it',
  async run(ctx) {
    const [a, b] = [await person(ctx), await person(ctx)];
    const staff = await createAdmin(ctx.admin, 'admin_support');
    await rpc(ctx, a, "select public.submit_support_ticket('buyer', 'account', null, null, null, 'Cannot sign in', 'My code does not arrive at all.') as r");
    const { rows: [ticket] } = await ctx.admin.query('select id from public.support_tickets where user_id = $1', [a.userId]);
    assert.equal(await unread(ctx, a), 0);
    await rpc(ctx, staff, "select public.support_case_reply('ticket', $1, 'We are looking at it now.') as r", [ticket.id]);
    assert.deepEqual([await unread(ctx, a), await unread(ctx, a, 'vendor'), await unread(ctx, b)], [1, 0, 0]);
    await rpc(ctx, a, "select public.support_case_read('ticket', $1) as r", [ticket.id]);
    assert.equal(await unread(ctx, a), 0);
    await assert.rejects(unread(ctx, a, 'staff'), /invalid_mode/);
  },
}];
