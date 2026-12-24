import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { assistTurn, call, makeChat, send, setFlag, svc } from '../p23x-fixtures.mjs';

export const title = 'Findings B and F, pilot lockdown: drafts and take-over summaries are buyer-only; ASSIST_ENABLED';

const listFor = (as, who, conversationId) =>
  call(as, who, "select public.buyer_list_assist_suggestions($1, 'any') as r", [conversationId]).then((r) => r.rows[0].r.suggestions ?? []);

export const tests = [
  {
    name: 'the vendor in the chat cannot list the buyer’s drafts; buyer and admin can',
    async run(ctx) {
      const x = await makeChat(ctx);
      await assistTurn(ctx.as, x.conversationId, 'My price is 100000 naira');
      assert.equal((await listFor(ctx.as, x.vendor, x.conversationId)).length, 0);
      assert.equal((await listFor(ctx.as, x.buyer, x.conversationId)).length, 1);
      assert.equal((await listFor(ctx.as, x.world.ops, x.conversationId)).length, 1);
    },
  },
  {
    name: 'the vendor’s own send does not return the draft or the counter',
    async run(ctx) {
      const x = await makeChat(ctx);
      const res = await send(ctx.as, x.vendor, x.conversationId, 'My price is 100000 naira');
      assert.equal(res.ok, true);
      assert.ok(!('assist' in res) && !('autopilot' in res), `returned: ${Object.keys(res)}`);
    },
  },
  {
    name: 'the vendor cannot read negotiation sessions (stored counters); anon cannot read messages',
    async run(ctx) {
      const x = await makeChat(ctx);
      await send(ctx.as, x.buyer, x.conversationId, 'Hello');
      await ctx.admin.query(
        `insert into public.negotiation_sessions (request_id, vendor_profile_id, state, last_buyer_amount_minor)
         values ($1, $2, 'COUNTERED', 7700000) on conflict do nothing`,
        [x.requestId, x.vendor.profileId],
      );
      const rows = await call(ctx.as, x.vendor, 'select count(*)::int as n from public.negotiation_sessions where request_id = $1', [x.requestId]);
      assert.equal(rows.rows[0].n, 0, 'vendor reads the counter table');
      let anonSeen = 0;
      try {
        anonSeen = (await ctx.as({ role: 'anon' }, (c) => c.query('select count(*)::int as n from public.messages'))).rows[0].n;
      } catch (error) {
        assert.match(error.message, /permission denied/);
      }
      assert.equal(anonSeen, 0, 'anon reads chat messages');
    },
  },
  {
    name: 'take-over summary is not in the chat the vendor reads, and the buyer still gets it',
    async run(ctx) {
      const x = await makeChat(ctx);
      await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', true);
      await ctx.admin.query(
        `insert into public.autopilot_runs (request_id, buyer_user_id, control_state, ceiling_minor, target_minor)
         values ($1, $2, 'AUTOPILOT_ACTIVE', 9000000, 8000000)`,
        [x.requestId, x.buyer],
      );
      const res = (
        await call(ctx.as, x.buyer, "select public.buyer_autopilot_control($1, 'take_over_vendor', $2) as r", [x.requestId, x.vendor.profileId])
      ).rows[0].r;
      assert.match(String(res.summary), /Summary for/);
      const seen = (await call(ctx.as, x.vendor, 'select public.conversation_get_messages($1, 0) as r', [x.conversationId])).rows[0].r;
      assert.ok(seen.length >= 1, 'the neutral line is still there');
      assert.ok(seen.every((m) => !/Summary for|Last counter/.test(m.body)), 'vendor reads the summary');
      await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', false);
    },
  },
  {
    name: 'ASSIST_ENABLED off: no draft, no list for the buyer, no send; only admin_super can switch it, audited',
    async run(ctx) {
      const x = await makeChat(ctx);
      const draft = await assistTurn(ctx.as, x.conversationId, 'My price is 100000 naira');
      await setFlag(ctx.admin, 'ASSIST_ENABLED', false);
      const off = await assistTurn(ctx.as, x.conversationId, 'My price is 120000 naira');
      assert.ok(!off.suggestion_id, 'a draft was created with the switch off');
      await send(ctx.as, x.vendor, x.conversationId, 'My price is 130000 naira');
      const count = await ctx.admin.query('select count(*)::int as n from public.agent_suggestions where conversation_id = $1', [x.conversationId]);
      assert.equal(count.rows[0].n, 1);
      assert.equal((await listFor(ctx.as, x.buyer, x.conversationId)).length, 0);
      const sent = (await call(ctx.as, x.buyer, "select public.buyer_resolve_assist_suggestion($1, 'send') as r", [draft.suggestion_id])).rows[0].r;
      assert.equal(sent.ok, false);
      assert.equal(sent.error, 'assist_disabled');
      const viaServer = (await svc(ctx.as, "select public.buyer_resolve_assist_suggestion($1, 'send', null, null, 'whatsapp') as r", [draft.suggestion_id])).rows[0].r;
      assert.equal(viaServer.error, 'assist_disabled');
      // Existing drafts stay readable to staff.
      assert.equal((await listFor(ctx.as, x.world.ops, x.conversationId)).length, 1);
      assert.equal((await svc(ctx.as, 'select public.assist_enabled() as r')).rows[0].r, false);

      await assert.rejects(call(ctx.as, x.world.ops, 'select public.admin_set_assist_enabled(true)'), /permission_denied/);
      await assert.rejects(call(ctx.as, x.buyer, 'select public.admin_set_assist_enabled(true)'), /permission_denied/);
      const boss = await createAdmin(ctx.admin, 'admin_super');
      await call(ctx.as, boss, "select public.admin_set_assist_enabled(true, 'scenario check')");
      const audit = await ctx.admin.query("select count(*)::int as n from public.audit_log where action = 'assist_enabled' and actor = $1", [boss.userId]);
      assert.equal(audit.rows[0].n, 1);
      await call(ctx.as, boss, 'select public.admin_set_assist_enabled(false)');
    },
  },
  {
    name: 'ASSIST_ENABLED is off by default',
    async run({ admin }) {
      await admin.query("delete from public.app_settings where key = 'ASSIST_ENABLED'");
      assert.equal((await admin.query('select public.assist_enabled() as r')).rows[0].r, false);
    },
  },
  {
    name: 'every Autopilot entry point refuses while AGENT_AUTOPILOT_ENABLED is off',
    async run(ctx) {
      const x = await makeChat(ctx);
      await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', false);
      await ctx.admin.query(
        `insert into public.autopilot_runs (request_id, buyer_user_id, control_state, ceiling_minor) values ($1, $2, 'PAUSED', 20000000)`,
        [x.requestId, x.buyer],
      );
      const q = async (who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;
      assert.equal((await q(x.buyer, "select public.buyer_confirm_autopilot($1, '{}'::jsonb, true) as r", [x.requestId])).code, 'autopilot_disabled');
      assert.equal((await q(x.buyer, "select public.buyer_autopilot_control($1, 'resume') as r", [x.requestId])).code, 'autopilot_disabled');
      assert.equal((await q(x.buyer, "select public.buyer_autopilot_control($1, 'hand_back') as r", [x.requestId])).code, 'autopilot_disabled');
      assert.equal((await svc(ctx.as, 'select public.autopilot_present_shortlist($1) as r', [x.requestId])).rows[0].r.code, 'autopilot_disabled');
      const approve = await q(x.buyer, 'select public.buyer_approve_autopilot_option($1, $2) as r', [x.requestId, x.quote.quoteId]);
      assert.equal(approve.code, 'autopilot_disabled', `approve: ${approve.ok}`);
      const turn = (await svc(ctx.as, "select public.agent_hub_autopilot_turn($1, 'Price is 100000') as r", [x.conversationId])).rows[0].r;
      assert.equal(turn.code, 'autopilot_disabled');
    },
  },
];
