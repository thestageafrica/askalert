import assert from 'node:assert/strict';
import { assistTurn, call, makeChat, send, setFlag, svc } from '../p23x-fixtures.mjs';

export const title = 'Finding D: no counter comes from the ceiling; a vendor can read no ceiling, target or budget';

const marginOf = (ceiling) => Math.max(100000, Math.round(ceiling * 0.02));

/** The counter Assist drafts for one vendor price under one ceiling (and optional target). */
async function assistCounter(ctx, { ceiling, target = null, price }) {
  const x = await makeChat(ctx, { budgetMax: ceiling });
  if (target) {
    await ctx.admin.query(`update public.requests set negotiation_settings = jsonb_build_object('targetMinor', $2::int) where id = $1`, [x.requestId, target]);
  }
  const res = await assistTurn(ctx.as, x.conversationId, `My price is ${price} naira`);
  return res.amount_minor ?? null;
}

async function autopilotCounter(ctx, { ceiling, target = null, price }) {
  const x = await makeChat(ctx, { budgetMax: ceiling, involvement: 'autopilot' });
  await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', true);
  await ctx.admin.query(
    `insert into public.autopilot_runs (request_id, buyer_user_id, control_state, ceiling_minor, target_minor, max_rounds)
     values ($1, $2, 'AUTOPILOT_ACTIVE', $3, $4, 3)`,
    [x.requestId, x.buyer, ceiling, target],
  );
  const res = (
    await svc(ctx.as, "select public.agent_hub_autopilot_turn($1, $2) as r", [x.conversationId, `My price is ${price} naira`])
  ).rows[0].r;
  await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', false);
  return res.sent ? res.amount_minor : null;
}

async function marginTest(ctx, counter) {
  // Same vendor price and target, different ceilings: a counter that is sent must be identical,
  // and none may sit within the margin of the ceiling.
  for (const shape of [{ price: 100000 }, { price: 100000, target: 8000000 }]) {
    const seen = [];
    for (const ceiling of [5000000, 9000000, 9100000, 20000000]) {
      const amount = await counter(ctx, { ceiling, ...shape });
      if (amount == null) continue;
      assert.ok(ceiling - amount >= marginOf(ceiling), `counter ${amount} is within the margin of ceiling ${ceiling}`);
      seen.push(amount);
    }
    assert.ok(seen.length >= 1, 'no counter at all, even far under the ceiling');
    assert.equal(new Set(seen).size, 1, `counter changes with the ceiling: ${seen}`);
  }
}

export const tests = [
  { name: 'Assist: margin from ceiling', run: (ctx) => marginTest(ctx, assistCounter) },
  { name: 'Autopilot: margin from ceiling', run: (ctx) => marginTest(ctx, autopilotCounter) },
  {
    name: 'catalogue: as the vendor, no readable table, view or function shows the ceiling, target or budget',
    async run(ctx) {
      const CEILING = 9137700;
      const TARGET = 7211300;
      const x = await makeChat(ctx, { budgetMax: CEILING });
      await ctx.admin.query(`update public.requests set negotiation_settings = jsonb_build_object('targetMinor', $2::int, 'ceilingMinor', $3::int) where id = $1`, [x.requestId, TARGET, CEILING]);
      await send(ctx.as, x.vendor, x.conversationId, 'My price is 100000 naira');
      await send(ctx.as, x.buyer, x.conversationId, 'Thank you');
      const needles = [String(CEILING), String(TARGET), '91,377', '91377', '72,113', '72113'];
      const leaks = [];
      const scan = (label, text) => {
        // A random ID can hold these digits, so an ID, or a longer run of letters and digits around them, does not count.
        const plain = text.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '');
        if (needles.some((n) => new RegExp(`(?<![0-9a-z.])${n}(?![0-9a-z])`, 'i').test(plain))) leaks.push(label);
      };

      // Positive control: the same scan must find the figures where the buyer is allowed to read them.
      const own = await ctx.as({ role: 'authenticated', sub: x.buyer }, (c) => c.query('select * from public.requests where id = $1', [x.requestId]));
      scan('control', JSON.stringify(own.rows));
      assert.deepEqual(leaks.splice(0), ['control'], 'the scan cannot see a figure that is there');
      const tables = (
        await ctx.admin.query(
          `select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','p')
             and has_any_column_privilege('authenticated', c.oid, 'select')`,
        )
      ).rows;
      for (const { relname } of tables) {
        for (const role of ['authenticated', 'anon']) {
          try {
            const res = await ctx.as({ role, ...(role === 'anon' ? {} : { sub: x.vendor.userId }) }, (c) => c.query(`select * from public."${relname}" limit 500`));
            scan(`${role}:${relname}`, JSON.stringify(res.rows));
          } catch (error) {
            if (!/permission denied/.test(error.message)) leaks.push(`unreadable:${relname}:${error.code}`);
          }
        }
      }
      const rpc = async (label, sql, params = []) => {
        try {
          const res = await call(ctx.as, x.vendor, sql, params);
          scan(label, JSON.stringify(res.rows));
        } catch (error) {
          // A refusal is fine. A call that names a missing function would be checking nothing.
          if (error.code === '42883') leaks.push(`${label}: no such function`);
        }
      };
      await rpc('conversation_get_messages', 'select public.conversation_get_messages($1, 0) as r', [x.conversationId]);
      await rpc('conversation_list_for_me', 'select public.conversation_list_for_me() as r');
      await rpc('hub_list_conversations', "select public.hub_list_conversations('vendor') as r");
      await rpc('negotiation_list_for_request', 'select public.negotiation_list_for_request($1) as r', [x.requestId]);
      await rpc('buyer_list_assist_suggestions', "select public.buyer_list_assist_suggestions($1, 'any') as r", [x.conversationId]);
      await rpc('buyer_get_autopilot_status', 'select public.buyer_get_autopilot_status($1) as r', [x.requestId]);
      await rpc('buyer_get_request_detail', 'select public.buyer_get_request_detail($1) as r', [x.requestId]);
      await rpc('vendor_list_leads', 'select public.vendor_list_leads() as r');
      const lead = (await ctx.admin.query('select id from public.vendor_leads where request_id = $1', [x.requestId])).rows[0];
      await rpc('vendor_get_lead', 'select public.vendor_get_lead($1) as r', [lead.id]);
      await rpc('vendor_list_earnings', 'select public.vendor_list_earnings() as r');
      await rpc('vendor_list_bookings', 'select public.vendor_list_bookings() as r');
      await rpc('notification_list', "select public.notification_list('vendor', 50, 0) as r");
      const queued = await ctx.admin.query(
        `select payload::text as t from public.whatsapp_outbox where identity_id in (select id from public.whatsapp_identities where user_id = $1)`,
        [x.vendor.userId],
      );
      scan('vendor whatsapp_outbox', JSON.stringify(queued.rows));
      assert.deepEqual(leaks, []);
    },
  },
];
