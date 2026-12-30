import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clearTestCatalog } from '../p13x-fixtures.mjs';
import { createAdmin, signedIn } from '../helpers.mjs';
import { answerCapture, waPhone } from '../wa-client.mjs';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000317_quiet_bot_during_takeover${ext}`, import.meta.url), 'utf8');

export const title = 'While staff hold a WhatsApp chat, the buyer gets what staff write and nothing the bot writes';

export async function setup({ admin: db }) {
  // Other scenarios leave a catalogue of made-up services published; this one asks for a real one.
  await clearTestCatalog(db);
  return {};
}

const shared = {};
const q = async (ctx, text, values) => (await ctx.admin.query(text, values)).rows;
const staff = (ctx, text, values) => ctx.as(signedIn(shared.boss.userId), (c) => c.query(text, values));
const thread = async (ctx) => (await q(ctx, 'select * from public.threads where id = $1', [shared.thread]))[0];
/** Queues a message as a job would, and says what became of it. */
const queue = async (ctx, key, body = 'x') => (await q(ctx,
  `insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
   values ($1, $2, jsonb_build_object('kind', 'text', 'body', $3::text), 'queued') returning status, error_code`, [shared.identity, key, body]))[0];

export const tests = [
  {
    name: 'takeover: bot messages still waiting to go are dropped',
    async run(ctx) {
      shared.boss = await createAdmin(ctx.admin, 'admin_super');
      shared.phone = await waPhone(ctx.admin);
      await answerCapture(shared.phone, await shared.phone.say('I need AC repair in Lekki'));
      shared.identity = (await shared.phone.identity()).id;
      shared.thread = (await q(ctx, 'select id from public.threads where whatsapp_identity_id = $1', [shared.identity]))[0].id;
      await ctx.admin.query("update public.whatsapp_outbox set status = 'queued' where identity_id = $1", [shared.identity]);
      await staff(ctx, 'select public.admin_whatsapp_takeover($1, true, null)', [shared.thread]);
      assert.deepEqual(await q(ctx, "select 1 from public.whatsapp_outbox where identity_id = $1 and status = 'queued'", [shared.identity]), []);
    },
  },
  {
    name: 'staff reply: sent once, however often it is retried',
    async run(ctx) {
      const send = async () => (await staff(ctx, 'select public.admin_whatsapp_reply($1, $2) r', [shared.thread, 'Hello from the team'])).rows[0].r;
      const first = await send();
      const again = await send();
      assert.equal(again.duplicate, true);
      assert.equal(again.outbox_id, first.outbox_id);
      assert.equal((await q(ctx, "select 1 from public.whatsapp_outbox where identity_id = $1 and payload->>'body' = 'Hello from the team'", [shared.identity])).length, 1);
    },
  },
  {
    name: 'buyer reply: stored for the desk, never echoed or answered; MENU, START, status and LINK stay with staff',
    async run(ctx) {
      for (const word of ['when will they come?', 'menu', 'status', 'LINK', 'restart', 'help']) {
        const reply = await shared.phone.say(word);
        assert.deepEqual(reply.replies.filter((r) => r.status !== 'skipped').map((r) => r.payload.body), [], word);
      }
      const start = await shared.phone.say('START');
      assert.deepEqual(start.replies.filter((r) => r.status !== 'skipped').length, 1, 'only the START acknowledgement');
      const after = await thread(ctx);
      assert.equal(after.human_controlled, true);
      assert.equal(after.needs_reply, true);
      assert.equal((await q(ctx, "select 1 from public.messages where thread_id = $1 and direction = 'in' and body = 'when will they come?'", [shared.thread])).length, 1);
      assert.equal((await q(ctx, "select 1 from public.whatsapp_outbox where payload->>'body' like '%when will they come%'")).length, 0);
    },
  },
  {
    name: 'quote notices, reminders, account-link reminders and Autopilot messages are dropped',
    async run(ctx) {
      for (const key of ['buyer-offer:1', 'buyer-quote:1', 'buyer-status:shortlist_reminder:1', 'buyer-status:review_request:1',
        'waiting-confirm:1', 'account-reminder:1', 'autopilot:1', 'fallback:1']) {
        assert.deepEqual(await queue(ctx, `${key}-378`), { status: 'skipped', error_code: 'staff_takeover' }, key);
      }
    },
  },
  {
    name: 'payment, refund and booking notices still go, marked automatic on the desk',
    async run(ctx) {
      for (const key of ['booking:event-378:buyer', 'buyer-status:payment_due:378']) {
        assert.equal((await queue(ctx, key, `Notice ${key}`)).status, 'queued', key);
        assert.equal((await q(ctx, "select 1 from public.messages where thread_id = $1 and sender_role = 'system' and body = $2", [shared.thread, `Automatic message: Notice ${key}`])).length, 1);
      }
    },
  },
  {
    name: 'the holding line is off unless the owner turns it on, and then goes once per takeover',
    async run(ctx) {
      const held = () => q(ctx, "select 1 from public.whatsapp_outbox where identity_id = $1 and idempotency_key like 'human-wait:%' and status <> 'skipped'", [shared.identity]);
      assert.equal((await held()).length, 0);
      const support = await createAdmin(ctx.admin, 'admin_support');
      await assert.rejects(ctx.as(signedIn(support.userId), (c) => c.query('select public.set_whatsapp_takeover_holding_reply(true)')), /not_authorised/);
      await staff(ctx, 'select public.set_whatsapp_takeover_holding_reply(true)');
      await shared.phone.say('hello?');
      await shared.phone.say('are you there?');
      assert.equal((await held()).length, 1);
      await staff(ctx, 'select public.set_whatsapp_takeover_holding_reply(false)');
    },
  },
  {
    name: 'resume: nothing held back is sent, the unanswered message stays on the attention list, and the bot answers again',
    async run(ctx) {
      const before = (await q(ctx, "select count(*)::int n from public.whatsapp_outbox where identity_id = $1 and status = 'queued'", [shared.identity]))[0].n;
      await staff(ctx, 'select public.admin_whatsapp_takeover($1, false, null)', [shared.thread]);
      assert.equal((await q(ctx, "select count(*)::int n from public.whatsapp_outbox where identity_id = $1 and status = 'queued'", [shared.identity]))[0].n, before);
      const after = await thread(ctx);
      assert.equal(after.needs_reply, true);
      assert.equal(after.desk_status, 'needs_human');
      const reply = await shared.phone.say('status');
      assert.ok(reply.replies.some((r) => r.status !== 'skipped'), 'the bot is back');
      await shared.phone.close();
    },
  },
  {
    name: 'migration 317 rolls back and applies again',
    async run(ctx) {
      const has = async () => (await q(ctx, "select 1 from pg_trigger where tgname = 'whatsapp_outbox_during_takeover'")).length;
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.equal(await has(), 0);
      await ctx.admin.query(sql('migrations', '.sql'));
      assert.equal(await has(), 1);
    },
  },
];
