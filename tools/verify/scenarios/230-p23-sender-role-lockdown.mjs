import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { assistTurn, call, makeChat, send, svc } from '../p23x-fixtures.mjs';

export const title = 'Findings A and C: a signed-in session cannot send as the agent or run internal turns';

const INTERNAL = [
  'agent_hub_assist_turn',
  'agent_hub_autopilot_turn',
  'agent_hub_concierge_turn',
  'agent_hub_vendor_liaison_turn',
  'agent_record_decision',
  'agent_moderate_relay',
  'autopilot_on_quote_received',
  'negotiation_ensure_session',
  'booking_other_party',
];

export const tests = [
  {
    name: 'conversation_send refuses a caller-chosen agent role from the buyer and the vendor',
    async run(ctx) {
      const x = await makeChat(ctx);
      await assert.rejects(send(ctx.as, x.buyer, x.conversationId, 'Call me on 08031234567', 'agent'), /forbidden_sender/);
      await assert.rejects(send(ctx.as, x.vendor, x.conversationId, 'Hello', 'agent'), /forbidden_sender/);
      await assert.rejects(send(ctx.as, x.buyer, x.conversationId, 'Hello', 'buyer'), /forbidden_sender/);
      const n = await ctx.admin.query("select count(*)::int as n from public.messages where conversation_id = $1 and sender_role = 'agent'", [x.conversationId]);
      assert.equal(n.rows[0].n, 0);
    },
  },
  {
    name: 'no internal turn function is executable by anon or a signed-in user',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select p.proname from pg_proc p
          where p.pronamespace = 'public'::regnamespace and p.proname = any($1)
            and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
          order by 1`,
        [INTERNAL],
      );
      assert.deepEqual(rows.map((r) => r.proname), []);
    },
  },
  {
    name: 'a stranger cannot make a draft on someone else’s chat',
    async run(ctx) {
      const x = await makeChat(ctx);
      const stranger = randomUUID();
      await ctx.admin.query('insert into auth.users (id, email) values ($1, $2)', [stranger, `${stranger}@p230.test`]);
      await assert.rejects(
        call(ctx.as, stranger, 'select public.agent_hub_assist_turn($1, $2) as r', [x.conversationId, 'Quote is ₦88,000']),
        /permission denied/,
      );
    },
  },
  {
    name: 'server code can still send as the agent, and an approved draft still goes out labelled',
    async run(ctx) {
      const x = await makeChat(ctx);
      const byServer = (await svc(ctx.as, "select public.conversation_send($1, 'Thanks, noted.', 'in_app', 'agent') as r", [x.conversationId])).rows[0].r;
      assert.equal(byServer.ok, true);
      const draft = await assistTurn(ctx.as, x.conversationId, 'My price is 100000 naira');
      const sent = (
        await call(ctx.as, x.buyer, "select public.buyer_resolve_assist_suggestion($1, 'send') as r", [draft.suggestion_id])
      ).rows[0].r;
      assert.equal(sent.sent, true, JSON.stringify(sent));
      // The permission to send as the agent ends with that call.
      await assert.rejects(send(ctx.as, x.buyer, x.conversationId, 'Hello', 'agent'), /forbidden_sender/);
    },
  },
  {
    name: 'an edited draft is masked like any buyer message before it goes out as the agent',
    async run(ctx) {
      const x = await makeChat(ctx);
      const draft = await assistTurn(ctx.as, x.conversationId, 'My price is 100000 naira');
      const res = (
        await call(ctx.as, x.buyer, "select public.buyer_resolve_assist_suggestion($1, 'edit', $2) as r", [
          draft.suggestion_id,
          'Reach me on buyer.person@example.com please',
        ])
      ).rows[0].r;
      const { rows } = await ctx.admin.query("select body from public.messages where conversation_id = $1 and sender_role = 'agent'", [x.conversationId]);
      assert.ok(rows.every((r) => !r.body.includes('example.com')), `address went out: ok=${res.ok}`);
    },
  },
];
