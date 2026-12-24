import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { svc } from '../p24x-fixtures.mjs';
import { makeChat, send } from '../p23x-fixtures.mjs';

export const title = 'A number a paid, active booking allows is not flagged by the rules or the model; other contacts still are';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const PHONE = 'My number is 0803 123 4567';
// Recorded checker answers. No model is called here.
const LEAK = { action: 'block', flags: ['contact_leak'], code: 'model_block' };
const CLEAN = { action: 'allow', flags: [], code: 'model_allow' };

const setMode = (admin, mode) =>
  admin.query("update public.app_settings set value = jsonb_build_object('mode', $1::text) where key = 'moderator.mode'", [mode]);
const resetState = (admin) =>
  admin.query(`update public.app_settings set value = '{"rules_only":false,"first_failure_at":null,"since":null,"last_probe_at":null}'::jsonb where key = 'moderator.state'`);
const unlimited = (admin) => admin.query('delete from public.usage_events').catch(() => undefined);

async function chat(ctx) {
  await resetState(ctx.admin);
  const c = await makeChat(ctx, { involvement: 'relay' });
  const buyerId = c.buyer.userId ?? c.buyer;
  const visitId = (
    await ctx.admin.query(
      `insert into public.inspection_bookings (request_id, buyer_user_id, vendor_profile_id, service_slug, fee_minor, scheduled_at)
       values ($1, $2, $3, 'plumbing', 500000, '2027-01-05T09:00:00Z') returning id`,
      [c.requestId, buyerId, c.vendor.profileId],
    )
  ).rows[0].id;
  return { ...c, buyerId, visitId };
}
async function pay(admin, c) {
  const id = randomUUID();
  await admin.query(
    `insert into public.payments (id, inspection_booking_id, buyer_user_id, vendor_profile_id, purpose, amount_minor, status)
     values ($1, $2, $3, $4, 'inspection_fee', 500000, 'pending')`,
    [id, c.visitId, c.buyerId, c.vendor.profileId],
  );
  await admin.query("update public.payments set status = 'paid' where id = $1", [id]);
  return id;
}
const ruleFlags = async (ctx, c, text, role = 'vendor') =>
  (await svc(ctx.as, 'select public.agent_moderate_relay($1, $2, $3) as r', [c.conversationId, text, role])).rows[0].r.flags;
async function say(ctx, c, text) {
  await unlimited(ctx.admin);
  return (await send(ctx.as, c.vendor, c.conversationId, text)).message_id;
}
/** The checker claims the message and answers with a recorded response; returns what it was shown and what was recorded. */
async function check(ctx, messageId, answer) {
  const [job] = (await svc(ctx.as, 'select public.moderation_claim_pending($1, 20) as r', [messageId])).rows[0].r;
  await svc(ctx.as, 'select public.moderation_model_result($1, $2, $3, $4, 0.9, $5)', [job.review_id, answer.action, answer.flags, answer.code, 'recorded']);
  const verdict = (await ctx.admin.query('select category from public.moderation_verdicts where message_id = $1', [messageId])).rows[0];
  const review = (await ctx.admin.query('select state, flags, model_action from public.moderation_reviews where message_id = $1', [messageId])).rows[0];
  return { shown: job.body, category: verdict?.category, ...review };
}

export const tests = [
  {
    name: 'unpaid: the rules and the model flag the number',
    async run(ctx) {
      await setMode(ctx.admin, 'shadow');
      const c = await chat(ctx);
      assert.ok((await ruleFlags(ctx, c, PHONE)).includes('contact_leak'));
      const got = await check(ctx, await say(ctx, c, PHONE), LEAK);
      assert.equal(got.category, 'contact_leak');
    },
  },
  {
    name: 'paid and active: neither flags the number, and test-mode counts leave it out',
    async run(ctx) {
      await setMode(ctx.admin, 'shadow');
      const c = await chat(ctx);
      await pay(ctx.admin, c);
      for (const [role, text] of [['vendor', PHONE], ['buyer', 'call me on 0803 123 4567']]) {
        assert.deepEqual(await ruleFlags(ctx, c, text, role), [], text);
      }
      for (const answer of [LEAK, CLEAN]) {
        const got = await check(ctx, await say(ctx, c, PHONE), answer);
        assert.doesNotMatch(got.shown, /0803/);
        assert.equal(got.category, 'none');
        assert.deepEqual([got.model_action, got.flags], ['allow', []]);
      }
      // Another reason stays, without the contact flag.
      const angry = await check(ctx, await say(ctx, c, PHONE), { action: 'review', flags: ['contact_leak', 'anger'], code: 'model_review' });
      assert.deepEqual([angry.category, angry.flags], ['anger', ['anger']]);
    },
  },
  {
    name: 'paid and active: emails, handles, links, disguised numbers and a move elsewhere are still flagged',
    async run(ctx) {
      await setMode(ctx.admin, 'shadow');
      const c = await chat(ctx);
      await pay(ctx.admin, c);
      for (const text of ['write to ada@example.com', 'find me @chidi_fix on instagram', 'book at https://ade.example/book', `${PHONE} or ada@example.com`, 'WhatsApp me on 0803 123 4567', 'o8o3 123 4567']) {
        assert.ok((await ruleFlags(ctx, c, text)).includes('contact_leak'), text);
      }
      // A handle written without @ is masked but the rules do not flag it, paid or not; the model's flag on it is kept.
      for (const text of [`${PHONE} or ada@example.com`, `${PHONE} IG: chidi_fix`]) {
        const got = await check(ctx, await say(ctx, c, text), LEAK);
        assert.doesNotMatch(got.shown, /0803|chidi|example\.com/);
        assert.equal(got.category, 'contact_leak', text);
      }
    },
  },
  {
    name: 'cancelled and refunded bookings: flagged again',
    async run(ctx) {
      const { admin } = ctx;
      await setMode(admin, 'shadow');
      for (const end of [
        (c) => admin.query("update public.inspection_bookings set state = 'CANCELLED' where id = $1", [c.visitId]),
        (c, payId) => admin.query("update public.payments set status = 'refunded' where id = $1", [payId]),
      ]) {
        const c = await chat(ctx);
        const payId = await pay(admin, c);
        await end(c, payId);
        assert.ok((await ruleFlags(ctx, c, PHONE)).includes('contact_leak'));
        assert.equal((await check(ctx, await say(ctx, c, PHONE), LEAK)).category, 'contact_leak');
      }
    },
  },
  {
    name: 'enforce mode: the model is not shown the allowed number, and the message is released',
    async run(ctx) {
      const { admin } = ctx;
      await setMode(admin, 'enforce');
      try {
        const c = await chat(ctx);
        await pay(admin, c);
        const id = await say(ctx, c, PHONE);
        const got = await check(ctx, id, LEAK);
        assert.doesNotMatch(got.shown, /0803/);
        assert.equal(got.state, 'released');
        const message = (await admin.query('select body, status from public.messages where id = $1', [id])).rows[0];
        assert.deepEqual([message.body, message.status], [PHONE, 'received']);
      } finally {
        await setMode(admin, 'off');
      }
    },
  },
  {
    name: 'the rollback restores the earlier functions and re-applies cleanly',
    async run(ctx) {
      const { admin } = ctx;
      const c = await chat(ctx);
      await pay(admin, c);
      await admin.query(sqlFile('rollbacks', '20261211000247_paid_chat_number_not_flagged.down.sql'));
      assert.ok((await ruleFlags(ctx, c, PHONE)).includes('contact_leak'));
      await admin.query(sqlFile('migrations', '20261211000247_paid_chat_number_not_flagged.sql'));
      assert.deepEqual(await ruleFlags(ctx, c, PHONE), []);
    },
  },
];
