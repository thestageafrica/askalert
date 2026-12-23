import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { choose } from '../p13x-fixtures.mjs';
import { makeChat, send, svc } from '../p23x-fixtures.mjs';

export const title = 'Finding G: a dispute or read-only chat also holds for service-role callers (app, WhatsApp, outbound)';

async function bookedChat(ctx) {
  const x = await makeChat(ctx);
  const chosen = await choose(ctx, x.world, x.quote);
  const identityId = randomUUID();
  const phone = `+2348${Math.floor(10000000 + Math.random() * 89999999)}`;
  await ctx.admin.query(
    'insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at) values ($1, $2, $3, $4, now(), now())',
    [identityId, phone, `p233-${identityId}`, x.vendor.userId],
  );
  await send(ctx.as, x.buyer, x.conversationId, 'Hello');
  return { ...x, bookingId: chosen.bookingId, identityId };
}

const dispute = (ctx, x) => ctx.admin.query("update public.bookings set current_stage = 'disputed' where id = $1", [x.bookingId]);

/** Closed more than 7 days ago: the chat is read-only. */
async function readOnly(ctx, x) {
  await ctx.admin.query("update public.bookings set status = 'cancelled', current_stage = 'cancelled' where id = $1", [x.bookingId]);
  await ctx.admin.query(
    "insert into public.booking_events (booking_id, event_key, actor_role, created_at) values ($1, 'booking_cancelled', 'buyer', now() - interval '9 days')",
    [x.bookingId],
  );
  const rule = (await ctx.admin.query("select public.booking_chat_rule($1, 'vendor') as r", [x.bookingId])).rows[0].r;
  assert.equal(rule, 'read_only', 'fixture did not make the chat read-only');
}

const relay = async (ctx, x) =>
  (await svc(ctx.as, 'select public.whatsapp_relay_inbound($1, $2, null, $3) as r', [x.identityId, 'Are you there?', x.conversationId])).rows[0].r;
const count = async (ctx, x) =>
  (await ctx.admin.query("select count(*)::int as n from public.messages where conversation_id = $1 and sender_role in ('buyer','vendor','agent')", [x.conversationId])).rows[0].n;

async function refusedEverywhere(ctx, x, rule) {
  const before = await count(ctx, x);
  await assert.rejects(send(ctx.as, x.vendor, x.conversationId, 'App message'), rule);
  await assert.rejects(svc(ctx.as, "select public.conversation_send($1, 'Server message', 'whatsapp', 'vendor') as r", [x.conversationId]), rule);
  await assert.rejects(svc(ctx.as, "select public.conversation_send($1, 'Agent message', 'in_app', 'agent') as r", [x.conversationId]), rule);
  const res = await relay(ctx, x);
  assert.notEqual(res.status, 'sent', 'WhatsApp reply got through');
  assert.equal(await count(ctx, x), before);
  const msg = (await ctx.admin.query('select id from public.messages where conversation_id = $1 order by seq desc limit 1', [x.conversationId])).rows[0].id;
  const out = (await svc(ctx.as, "select public.conversation_notify_relay($1, $2, 'vendor', 'Held text', false) as r", [x.conversationId, msg])).rows[0].r;
  assert.equal(out.ok, false, 'outbound still queued');
  assert.match(String(out.reason), /^chat_/);
}

export const tests = [
  {
    name: 'open dispute: app, service role, WhatsApp reply and outbound are all refused',
    async run(ctx) {
      const x = await bookedChat(ctx);
      assert.equal((await relay(ctx, x)).status, 'sent', 'control: the reply works before the dispute');
      await dispute(ctx, x);
      await refusedEverywhere(ctx, x, /chat_locked/);
    },
  },
  {
    name: 'read-only chat: app, service role, WhatsApp reply and outbound are all refused',
    async run(ctx) {
      const x = await bookedChat(ctx);
      await readOnly(ctx, x);
      await refusedEverywhere(ctx, x, /chat_closed/);
    },
  },
];
