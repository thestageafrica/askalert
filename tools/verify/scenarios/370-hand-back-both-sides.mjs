import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call, newBuyer } from '../p13x-fixtures.mjs';

export const title = 'When a hold on a chat ends, the WhatsApp desk and the app chat both show the bot active';

const sql = (kind, end) => readFileSync(new URL(`../../../supabase/${kind}/20261211000309_hand_back_both_sides${end}`, import.meta.url), 'utf8');

const service = (ctx, staff, text, params) =>
  // Staff actions need the second sign-in step.
  ctx.as({ role: 'service_role', sub: staff?.userId ?? null, aal: 'aal2' }, (db) => db.query(text, params));

/** One buyer on WhatsApp: a request, its app chat, the desk thread and the link between them. */
async function chat(ctx, { bound = true } = {}) {
  const identityId = (await ctx.admin.query(
    'insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, $2) returning id',
    [`+234809${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, randomUUID()],
  )).rows[0].id;
  const waBuyerId = (await ctx.admin.query(
    "insert into public.whatsapp_buyers (whatsapp_identity_id, display_name) values ($1, 'Buyer') returning id", [identityId],
  )).rows[0].id;
  const requestId = (await ctx.admin.query(
    `insert into public.requests (category_slug, area_slug, need_payload, status, request_source, whatsapp_identity_id, whatsapp_buyer_id)
     values ('plumbing', 'lekki', '{}'::jsonb, 'active', 'whatsapp', $1, $2) returning id`, [identityId, waBuyerId],
  )).rows[0].id;
  const threadId = (await ctx.admin.query(
    "insert into public.threads (request_id, channel, whatsapp_identity_id, status, human_controlled) values ($1, 'whatsapp', $2, 'open', false) returning id",
    [requestId, identityId],
  )).rows[0].id;
  const conversationId = (await service(ctx, null, 'select public.conversation_ensure_buyer_concierge($1) as r', [requestId])).rows[0].r.conversation_id;
  await ctx.admin.query(
    "insert into public.conversation_participants (conversation_id, participant_key, role, whatsapp_identity_id, channel_preference) values ($1, $2, 'buyer', $3, 'whatsapp') on conflict do nothing",
    [conversationId, `wa:${identityId}`, identityId],
  );
  if (bound) {
    await ctx.admin.query(
      "insert into public.channel_bindings (conversation_id, channel, external_id, thread_id) values ($1, 'whatsapp', $2::text, $2::uuid) on conflict (channel, external_id) do update set conversation_id = excluded.conversation_id",
      [conversationId, threadId],
    );
  }
  return { requestId, threadId, conversationId };
}

const state = async (ctx, c) => (await ctx.admin.query(
  `select t.human_controlled as held, t.desk_status as desk, t.needs_reply, v.status as app, v.taken_over_by
     from public.threads t, public.conversations v where t.id = $1 and v.id = $2`, [c.threadId, c.conversationId],
)).rows[0];
const botBoth = async (ctx, c, label) => {
  const s = await state(ctx, c);
  assert.deepEqual([s.held, s.desk, s.app, s.taken_over_by], [false, 'bot_active', 'open', null], label);
};
/** What the desk screen does on "Take over": two calls. */
const takeover = async (ctx, staff, c) => {
  await call(ctx.as, staff, 'select public.admin_whatsapp_takeover($1, true, null)', [c.threadId]);
  await call(ctx.as, staff, 'select public.conversation_takeover($1)', [c.conversationId]);
};
const resume = (ctx, staff, c) => call(ctx.as, staff, 'select public.admin_whatsapp_takeover($1, false, null)', [c.threadId]);
const say = (ctx, c, role) => ctx.admin.query(
  `insert into public.messages (conversation_id, thread_id, sender_role, channel, direction, kind, body, status)
   values ($1, $2, $3, 'app', 'in', 'text', 'x', 'sent')`, [c.conversationId, c.threadId, role],
);

export const tests = [
  {
    name: 'before: Resume bot left the app chat taken over; after: one step hands back both sides',
    async run(ctx) {
      const staff = await createAdmin(ctx.admin, 'admin_support');
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      const old = await chat(ctx);
      await takeover(ctx, staff, old);
      await resume(ctx, staff, old);
      assert.deepEqual([(await state(ctx, old)).held, (await state(ctx, old)).app], [false, 'taken_over'], 'the fault, reproduced');
      await ctx.admin.query(sql('migrations', '.sql'));
      await botBoth(ctx, old, 'repaired');

      const c = await chat(ctx);
      await takeover(ctx, staff, c);
      assert.equal((await state(ctx, c)).app, 'taken_over');
      await resume(ctx, staff, c);
      await botBoth(ctx, c, 'Resume bot');
    },
  },
  {
    name: 'every other way a hold ends clears both sides',
    async run(ctx) {
      const staff = await createAdmin(ctx.admin, 'admin_operations');

      const back = await chat(ctx);
      await takeover(ctx, staff, back);
      await service(ctx, staff, 'select public.conversation_handback($1)', [back.conversationId]);
      await botBoth(ctx, back, 'hand-back from the app chat');

      const unbound = await chat(ctx, { bound: false });
      await takeover(ctx, staff, unbound);
      await service(ctx, staff, 'select public.conversation_handback($1)', [unbound.conversationId]);
      await botBoth(ctx, unbound, 'hand-back with no binding');

      const late = await chat(ctx);
      await takeover(ctx, staff, late);
      await ctx.admin.query("update public.threads set human_controlled_at = now() - interval '13 hours' where id = $1", [late.threadId]);
      // The take-over note itself counts as desk activity, so it is taken out to make the hold old.
      await ctx.admin.query('delete from public.messages where thread_id = $1 and author_admin_id is not null', [late.threadId]);
      await service(ctx, null, 'select public.whatsapp_expire_human_hold($1, 12)', [late.threadId]);
      await botBoth(ctx, late, '12 hour timeout');

      // START, "menu" and "restart" write the thread directly, as the service.
      const word = await chat(ctx);
      await takeover(ctx, staff, word);
      await ctx.admin.query("update public.threads set human_controlled = false, human_controlled_at = null, desk_status = 'bot_active' where id = $1", [word.threadId]);
      await botBoth(ctx, word, 'keyword');

      const moved = await chat(ctx);
      await takeover(ctx, staff, moved);
      await ctx.admin.query('delete from public.channel_bindings where thread_id = $1', [moved.threadId]);
      await resume(ctx, staff, moved);
      await botBoth(ctx, moved, 'binding moved to another chat');

      const flagOff = await chat(ctx);
      await ctx.admin.query("update public.conversations set status = 'taken_over' where id = $1", [flagOff.conversationId]);
      await resume(ctx, staff, flagOff);
      await botBoth(ctx, flagOff, 'Resume bot when the thread was not marked held');

      const auto = await chat(ctx);
      // Autopilot runs belong to an account, so this request has one.
      await ctx.admin.query('update public.requests set buyer_user_id = $2 where id = $1', [auto.requestId, await newBuyer(ctx.admin)]);
      await call(ctx.as, staff, 'select public.admin_autopilot_takeover($1)', [auto.requestId]);
      assert.deepEqual([(await state(ctx, auto)).held, (await state(ctx, auto)).app], [true, 'taken_over'], 'the desk shows the autopilot take-over');
      await resume(ctx, staff, auto);
      await botBoth(ctx, auto, 'autopilot take-over');
      const run = await ctx.admin.query('select control_state from public.autopilot_runs where request_id = $1', [auto.requestId]);
      assert.equal(run.rows[0].control_state, 'STOPPED');
    },
  },
  {
    name: 'the repair hands back stuck chats only, lists the unanswered buyer for staff, sends nothing and reports counts',
    async run(ctx) {
      const staff = await createAdmin(ctx.admin, 'admin_super');
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      const waiting = await chat(ctx);
      const answered = await chat(ctx);
      const held = await chat(ctx);
      for (const c of [waiting, answered, held]) await takeover(ctx, staff, c);
      await say(ctx, waiting, 'buyer');
      await say(ctx, answered, 'buyer');
      await say(ctx, answered, 'admin');
      await resume(ctx, staff, waiting);
      await resume(ctx, staff, answered);
      const appOnly = await chat(ctx, { bound: false });
      await ctx.admin.query('delete from public.conversation_participants where conversation_id = $1 and whatsapp_identity_id is not null', [appOnly.conversationId]);
      await ctx.admin.query("update public.conversations set status = 'taken_over' where id = $1", [appOnly.conversationId]);

      const sent = async () => (await ctx.admin.query('select (select count(*) from public.messages)::int as m, (select count(*) from public.whatsapp_outbox)::int as o')).rows[0];
      const before = await sent();
      const notices = [];
      const listen = (n) => notices.push(n.message);
      ctx.admin.on('notice', listen);
      await ctx.admin.query(sql('migrations', '.sql'));
      ctx.admin.off('notice', listen);
      console.log(`      ${notices.find((n) => n.startsWith('stuck takeovers'))}`);
      assert.ok(notices.includes('stuck takeovers repaired: 2, waiting for a reply: 1'));
      assert.deepEqual(await sent(), before, 'nothing is sent');

      assert.deepEqual([(await state(ctx, waiting)).app, (await state(ctx, waiting)).desk], ['open', 'needs_human']);
      assert.deepEqual([(await state(ctx, answered)).app, (await state(ctx, answered)).desk], ['open', 'bot_active']);
      assert.equal((await state(ctx, held)).app, 'taken_over', 'a chat staff still hold is left alone');
      const own = await ctx.admin.query('select status from public.conversations where id = $1', [appOnly.conversationId]);
      assert.equal(own.rows[0].status, 'taken_over', 'a chat with no WhatsApp side is left alone');
      const listed = await ctx.admin.query("select count(*)::int as n from public.admin_notifications where dedupe_key = $1", [`stuck-takeover:${waiting.threadId}`]);
      assert.equal(listed.rows[0].n, 1);
      const count = await call(ctx.as, staff, 'select public.admin_desk_attention_count() as n');
      assert.ok(count.rows[0].n >= 1);
    },
  },
];
